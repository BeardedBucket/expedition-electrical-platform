import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parse } from 'yaml';
import {
  artifactDigest,
  auditProductionIngestCoverage,
  bindProductionSupply,
  compareProductionCandidateToCanonical,
  prepareProductionIngestReview,
  productionPreparationCounts,
  projectAuthoredComponent,
  verifiedInstalledCoverageCheck,
} from '../packages/ingestion/dist/index.js';
import { deserializeJob } from '../packages/ingestion-runtime/dist/codec.js';
import { validateComponentLibraryRecord } from '../packages/engineering-core/dist/component-library.js';
import {
  evaluateInstalledSourceDrafts,
  replayInstalledSourceDrafts,
} from '../packages/engineering-core/dist/engineering-passport.js';
import {
  buildPortableEngineeringEnvelope,
  replayEngineeringEnvelope,
} from '../packages/engineering-core/dist/engineering-envelope-replay.js';

const [manifestArgument, destinationArgument] = process.argv.slice(2);
if (!manifestArgument || !destinationArgument)
  throw Error(
    'Usage: node scripts/inspect-engineering-ingestion.mjs RETAINED_REPLAY_MANIFEST OUTPUT_DIRECTORY',
  );
const repository = resolve(import.meta.dirname, '..');
const manifestPath = resolve(manifestArgument);
const destination = resolve(destinationArgument);
const fromRepository = relative(repository, destination);
if (
  fromRepository !== '..' &&
  !fromRepository.startsWith('..' + sep) &&
  !isAbsolute(fromRepository)
)
  throw Error('Inspection output requires a private output directory outside the repository.');
const hash = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const json = (value) => JSON.stringify(value, null, 2) + '\n';
const load = async (path) => JSON.parse(await readFile(path, 'utf8'));
const manifestBytes = await readFile(manifestPath);
const pinned = JSON.parse(manifestBytes);
const previousInspectionPath = join(
  dirname(manifestPath),
  'current-product-inspection',
  'CHATGPT_PRODUCT_INSPECTION.json',
);
const previousInspectionBytes = await readFile(previousInspectionPath);
const previousInspection = JSON.parse(previousInspectionBytes);
const previous = new Map(
  previousInspection.products.flatMap((product) => product.replays.map((row) => [row.key, row])),
);
const previousExecutionPath = join(dirname(manifestPath), 'verified-feature-supply-execution.json');
const previousExecutionBytes = await readFile(previousExecutionPath);
const priorExecution = JSON.parse(previousExecutionBytes);
const pinnedInventories = new Map(
  await Promise.all(
    previousInspection.independent_inventory_identities.map(async (entry) => {
      if (basename(entry.file) !== entry.file)
        throw Error('Inventory identity must be a repository documentation filename.');
      const bytes = await readFile(join(repository, 'docs', entry.file));
      if (hash(bytes) !== 'sha256:' + entry.sha256.replace(/^sha256:/, ''))
        throw Error(`Pinned inventory changed: ${entry.file}`);
      return [entry.file, JSON.parse(bytes)];
    }),
  ),
);
const create = (name, content) => writeFile(join(destination, name), content, { flag: 'wx' });

const readDirectory = async (directory, suffix, read) =>
  Promise.all(
    (await readdir(directory))
      .filter((name) => name.endsWith(suffix))
      .sort()
      .map((name) => read(join(directory, name))),
  );
const acquisitionProfiles = await readDirectory(
  join(repository, 'data', 'ingestion', 'manufacturer-acquisition-profiles'),
  '.json',
  load,
);
const canonicalRecords = await readDirectory(
  join(repository, 'data', 'components'),
  '.yaml',
  async (path) => {
    const bytes = await readFile(path);
    const record = validateComponentLibraryRecord(parse(bytes.toString('utf8')));
    if (!record.ok) throw Error(`Invalid canonical component fixture ${path}`);
    return { record: record.value, sha256: hash(bytes) };
  },
);

const revision = 'engineering-ingestion-contract.v1';
const records = [];
const engineeringReceipts = [];
const contractPath = join(repository, 'docs', 'MANUFACTURER_INGESTION_RECONCILIATION.md');
const contractDocument = await readFile(contractPath, 'utf8');
const contractSection = contractDocument
  .split('### Production contract alignment')[1]
  ?.split('## Representative source reconciliation')[0]
  ?.trim();
if (!contractSection) throw Error('The repository contract alignment section is missing.');
const requirements = contractSection
  .split(/\r?\n/)
  .filter((line) => line.startsWith('| ') && !line.startsWith('| ---'))
  .slice(1)
  .map((line) => {
    const [requirement, owner_and_units, canonical_and_consumer, ingestion_and_review, coverage] =
      line
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim());
    return { requirement, owner_and_units, canonical_and_consumer, ingestion_and_review, coverage };
  });

function auditBlockingLayer(observation) {
  if (observation.acquisition !== 'exact_edition')
    return 'publication_or_exact_edition_unavailable';
  if (!observation.assertion_extracted) return 'expected_assertion_not_observed_in_extraction';
  if (!observation.exact_applicability_fact_ids.length)
    return 'ownership_or_applicability_unresolved';
  if (!observation.complete_context_fact_ids.length) return 'material_source_scope_unresolved';
  const prospective = observation.proposals.filter((proposal) => proposal.disposition === 'mapped');
  if (!prospective.length) return 'semantic_interpretation_or_mapping_incomplete';
  if (!prospective.some((proposal) => proposal.projected)) return 'candidate_projection_held';
  if (observation.consumer && !observation.consumer_evaluation)
    return 'exact_current_consumer_witness_unavailable';
  return undefined;
}
async function fictionalTrackerPublication() {
  const uri = 'https://tracker-fixture.example.test/specification';
  const manufacturer = 'Fictional Array Controls';
  const model = 'Current Reference Controller';
  const code = 'FAC-15';
  const rows = [
    ['PV tracker test-input: terminals', 'fixture-input'],
    ['Tracker test-input: maximum short-circuit current', '15 A'],
  ];
  const product = {
    '@type': 'Product',
    name: model,
    model,
    sku: code,
    mpn: code,
    additionalProperty: rows.map(([name, value]) => ({ '@type': 'PropertyValue', name, value })),
  };
  const organization = {
    '@type': 'Organization',
    name: manufacturer,
    url: 'https://tracker-fixture.example.test/',
  };
  const text = `<html><body><main><h1>${model}</h1></main><script type="application/ld+json">${JSON.stringify(product)}</script><script type="application/ld+json">${JSON.stringify(organization)}</script></body></html>`;
  const bytes = new Uint8Array(Buffer.from(text, 'utf8'));
  const date = '2026-12-13T12:00:00Z';
  const prepared = await prepareProductionIngestReview({
    preparation_revision: revision,
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.tracker-replay',
      manufacturer,
      product_model: model,
      manufacturer_part_number: code,
      official_product_uri: uri,
    },
    adapter: {
      async capture() {
        return {
          status: 'success',
          issues: [],
          source: {
            requested_uri: uri,
            final_uri: uri,
            media_type: 'text/html',
            retrieved_at: date,
            response_status: 200,
            body: { bytes, text },
            content_hash: hash(bytes),
          },
        };
      },
    },
    policy: { now: () => date, max_captured_candidates: 0 },
  });
  const profile =
    prepared.status === 'review_ready' &&
    prepared.bridge.candidate?.component_data.engineering_profile;
  if (!profile) throw Error('The project-authored tracker publication failed to compose.');
  return { profile, source_digest: hash(bytes), preparation_digest: artifactDigest(prepared) };
}

for (const record of pinned.records) {
  const bytes = await readFile(record.export.file);
  const normalizedDigest = 'sha256:' + record.export.sha256.replace(/^sha256:/, '');
  if (bytes.length !== record.export.bytes || hash(bytes) !== normalizedDigest)
    throw Error(`Retained replay export identity mismatch for ${record.label}`);
  const archived = deserializeJob(gunzipSync(bytes).toString('utf8'));
  const seed = archived.acquisition.seed_capture.source;
  const captures = [
    seed,
    ...archived.acquisition.candidates.map((entry) => entry.capture?.source),
  ].filter(Boolean);
  const retainedByUrl = new Map(captures.map((capture) => [capture.requested_uri, capture]));
  for (const capture of captures)
    if (hash(capture.body.bytes) !== capture.content_hash)
      throw Error(`Retained publication identity mismatch for ${record.label}`);
  const profileBinding = archived.acquisition.artifact?.profile_binding?.profile_id;
  const profile = acquisitionProfiles.find((item) => item.id === profileBinding);
  if (profileBinding && !profile)
    throw Error(`Missing pinned acquisition profile for ${record.label}`);
  const replay = await prepareProductionIngestReview({
    intake: archived.intake,
    source_resolution: archived.source_resolution,
    profile,
    reviewed_publisher_catalog: canonicalRecords.map(({ record }) => record),
    preparation_revision: revision,
    adapter: {
      async capture(request) {
        const source = retainedByUrl.get(request.uri);
        return source
          ? { status: 'success', source, issues: [] }
          : {
              status: 'failed',
              issues: [
                {
                  code: 'network_error',
                  message: 'Publication unavailable in the pinned retained input.',
                },
              ],
            };
      },
    },
    policy: {
      now: () => seed.retrieved_at,
      // Exact pinned bytes define this offline replay budget. This adapter never
      // fetches a newly discovered URI, and PDF parser limits remain independent.
      max_acquisition_bytes: captures.reduce(
        (total, capture) => total + capture.body.bytes.length,
        0,
      ),
      max_captured_candidates: captures.length - 1,
    },
  });
  const ready = replay.status === 'review_ready' ? replay : undefined;
  const { candidate, facts, sources } = ready?.bridge ?? {};
  const comparison = candidate
    ? canonicalRecords.flatMap(({ record, sha256 }) => {
        if (record.manufacturer.toLowerCase() !== candidate.identity.manufacturer?.toLowerCase())
          return [];
        const result = compareProductionCandidateToCanonical(candidate, record, facts, sources);
        return result.identity_matches ? [{ ...result, canonical_raw_sha256: sha256 }] : [];
      })
    : [];
  const prior = previous.get(record.label);
  const inventorySelection = prior?.independent_inventory;
  const inventory = pinnedInventories.get(inventorySelection?.file)?.groups?.[
    inventorySelection?.group
  ];
  const currentAudit =
    inventorySelection?.exact_publication_match && inventory
      ? auditProductionIngestCoverage(
          replay,
          inventory.observations.map((item) => ({
            source: inventory.source,
            applicability: inventory.applicability,
            ...item,
          })),
          {
            required_publications: inventory.required_publications,
            required_uris: inventory.required_uris,
            revision_claims: inventory.revision_claims,
          },
        )
      : null;
  if (
    record.label === 'fixed.newpowa' &&
    candidate?.component_data.engineering_profile?.pv?.isc_a
  ) {
    const module = candidate.component_data.engineering_profile;
    const fictional = await fictionalTrackerPublication();
    const expectedSource = inventory?.observations.find((item) => item.id === 'isc');
    const referenceA = Number(expectedSource?.source_value.match(/^(\d+(?:\.\d+)?)\s*A$/)?.[1]);
    if (!Number.isFinite(referenceA))
      throw Error('The independent module short-circuit observation is missing.');
    const upperFactor = 1.1;
    const maxCurrentA = 15;
    for (const parallel of [1, 2]) {
      const expectedCurrentA = parallel * referenceA * upperFactor;
      const expectedStatus = expectedCurrentA <= maxCurrentA ? 'ELIGIBLE' : 'BLOCKED';
      const receipt = replayEngineeringEnvelope(
        buildPortableEngineeringEnvelope({
          schema_version: 'engineering-envelope-input.v1',
          profiles: [module, fictional.profile],
          pv: {
            controller_id: fictional.profile.component_id,
            strings: Array.from({ length: parallel }, (_, index) => ({
              id: `fixture-string-${index + 1}`,
              module_id: module.component_id,
              series_count: 1,
              tracker_id: 'test-input',
              terminal_id: 'fixture-input',
            })),
            current_upper_factors: {
              isc: upperFactor,
              imp: upperFactor,
              rationale: 'A project-authored upper factor for this provisional current comparison.',
            },
          },
        }),
      );
      const check = receipt.result.checks.find((item) => item.code === 'pv_short_circuit_current');
      engineeringReceipts.push({
        label: record.label,
        origin: 'current_publisher_module_candidate_with_fictional_ingested_tracker',
        independent_expectation: {
          source_observation: expectedSource,
          expectedCurrentA,
          maxCurrentA,
          expectedStatus,
        },
        same_status:
          check?.status === expectedStatus &&
          check.actual === expectedCurrentA &&
          check.limit === maxCurrentA,
        candidate_digest: artifactDigest(candidate),
        fictional_controller: fictional,
        receipt,
      });
    }
  }
  const supplyExecution = priorExecution.diagnostics.find(
    (item) => record.label === `fixed.${item.product}`,
  );
  if (ready && supplyExecution) {
    const componentId = supplyExecution.candidate_lineage.draft.product.id;
    const lineage = ready.proposals
      .filter((proposal) => proposal.target === 'electrical.input_voltage_range_v')
      .map((proposal) => bindProductionSupply(ready, proposal.id, componentId))
      .find(Boolean);
    if (lineage)
      for (const testCase of supplyExecution.cases) {
        const { original_input, catalog } = testCase.review.binding;
        const sourceRecord = projectAuthoredComponent(lineage.draft);
        const fixtureCatalog = catalog.map((item) =>
          item.id === componentId
            ? {
                ...item,
                engineering_profile: sourceRecord.engineering_profile,
              }
            : item,
        );
        const receipt = replayInstalledSourceDrafts(
          evaluateInstalledSourceDrafts(
            original_input,
            fixtureCatalog,
            testCase.fictional_project_premise,
          ),
        );
        engineeringReceipts.push({
          label: record.label,
          origin: 'current_candidate_with_retained_fictional_installation',
          independent_expectation: testCase.independent,
          historical_observed_status: testCase.observed_check.status,
          same_status: receipt.binding.checks[0]?.status === testCase.observed_check.status,
          independently_bound_execution:
            verifiedInstalledCoverageCheck(receipt, testCase.independent, ready) ?? null,
          candidate_lineage: lineage,
          receipt,
        });
      }
  }
  records.push({
    label: record.label,
    product: {
      manufacturer: archived.intake.manufacturer,
      model: archived.intake.product_model,
      order_code: archived.intake.manufacturer_part_number ?? null,
    },
    input: {
      archived_preparation: record.preparation_digest,
      replay_export_sha256: normalizedDigest,
      replay_export_bytes: bytes.length,
      publications: captures.map((source) => ({
        uri: source.final_uri,
        sha256: source.content_hash,
        bytes: source.body.bytes.length,
      })),
    },
    preparation: {
      digest: artifactDigest(replay),
      revision,
      status: replay.status,
      ...(ready ? {} : { reason: replay.reason }),
    },
    historical_counts: prior?.counts ?? null,
    independent_inventory: prior?.independent_inventory ?? null,
    current_independent_audit: currentAudit && {
      ...currentAudit,
      observations: currentAudit.observations.map((observation) => ({
        ...observation,
        blocking_layer: auditBlockingLayer(observation),
      })),
    },
    counts: productionPreparationCounts(replay),
    sources: replay.captures,
    candidate: candidate ?? null,
    canonical_comparison: comparison,
    qualified_facts: replay.qualified_facts,
    product_facts: facts ?? [],
    product_sources: sources ?? [],
    proposals: ready?.proposals ?? [],
    unresolved:
      ready?.bridge.non_projected ?? replay.qualifications.flatMap((item) => item.diagnostics),
    review_package: ready?.review_package ?? null,
  });
  console.log(`${record.label} ${replay.status} ${candidate ? 'candidate' : 'no candidate'}`);
}

const omissions = [
  'Publisher source bytes, original job envelopes and full extracted document blocks are excluded.',
  'Previously pinned inventories and their historical denominators are reported through the archived inspection inputs.',
  'Standalone current engineering execution receipts are included only when the current production candidate can supply their premises.',
];
const inspection = {
  version: revision,
  authority: 'isolated retained-source replay for human review',
  requirements,
  historical_inventory_identities: previousInspection.independent_inventory_identities,
  historical_acquisition_exception:
    previousInspection.products.find((product) => product.historical_manual)?.historical_manual ??
    null,
  historical_engineering_receipts: previousInspection.engineering_consumer_results,
  current_engineering_receipts: engineeringReceipts,
  historical_preservation: previousInspection.preservation,
  records,
  omissions,
};
const markdown = [
  '# Engineering-to-ingestion product inspection',
  '',
  `Preparation revision ${revision}. Each replay uses the retained publisher bytes. The approved corpus and durable jobs were read only.`,
  '',
  '| Retained publication | Product identity | Preparation | Candidate | Structured PV reference | Exact canonical comparisons |',
  '| --- | --- | --- | --- | --- | --- |',
  ...records.map(
    (row) =>
      `| ${row.label} | ${row.product.manufacturer} ${row.product.model} | ${row.preparation.status} | ${row.candidate ? 'Present' : 'Absent'} | ${row.candidate?.component_data?.engineering_profile?.pv ? 'Present' : 'Absent'} | ${row.canonical_comparison.length} |`,
  ),
  '',
  'The accompanying JSON contains the complete candidate assertions, supporting source bindings, comparison rows, unresolved items and retained independent expectations.',
  '',
  `Current engineering receipts generated from replayed candidates: ${engineeringReceipts.length}.`,
  '',
  '## Contract coverage',
  '',
  contractSection,
  '',
  '## Omissions',
  '',
  ...omissions.map((item) => '- ' + item),
  '',
].join('\n');
const outputTexts = {
  'CHATGPT_PRODUCT_INSPECTION.md': markdown,
  'CHATGPT_PRODUCT_INSPECTION.json': json(inspection),
};
const checkoutCommit = execFileSync('git', ['-C', repository, 'rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();
const checkoutChanges = execFileSync(
  'git',
  ['-C', repository, 'status', '--porcelain=v1', '--untracked-files=all'],
  { encoding: 'utf8' },
).trim();
const packageManifest = {
  version: revision,
  implementation_commit: checkoutChanges ? null : checkoutCommit,
  working_tree_base_commit: checkoutCommit,
  uncommitted_implementation: !!checkoutChanges,
  requirement_accounting: {
    file: relative(repository, contractPath),
    bytes: Buffer.byteLength(contractDocument),
    sha256: hash(contractDocument),
  },
  retained_manifest: {
    file: basename(manifestPath),
    bytes: manifestBytes.length,
    sha256: hash(manifestBytes),
  },
  retained_reference_inputs: [
    [previousInspectionPath, previousInspectionBytes],
    [previousExecutionPath, previousExecutionBytes],
  ].map(([file, bytes]) => ({ file: basename(file), bytes: bytes.length, sha256: hash(bytes) })),
  outputs: Object.entries(outputTexts).map(([file, text]) => ({
    file,
    bytes: Buffer.byteLength(text),
    sha256: hash(text),
  })),
  publication_bindings: records.map(({ label, input, preparation }) => ({
    label,
    input,
    current_preparation: preparation,
  })),
  omissions,
};
await mkdir(destination, { recursive: true });
for (const [file, content] of Object.entries(outputTexts)) await create(file, content);
await create('CHATGPT_PRODUCT_INSPECTION.manifest.json', json(packageManifest));
