import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { lstat, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parse } from 'yaml';
import { prepareReviewArchiveDirectory } from './project-review-archive.mjs';
import {
  artifactDigest,
  artifactReference,
  auditProductionIngestCoverage,
  bindProductionSupply,
  compareProductionCandidateToCanonical,
  finalizeProductionIngest,
  prepareProductionIngestReview,
  productionPreparationCounts,
  projectAuthoredComponent,
  readEngineeringVerificationPreview,
  reviewPackageSnapshot,
  verifyCanonicalEngineering,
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
import { bindInstalledOperating } from '../packages/engineering-core/dist/installed-operating-bridge.js';

const [manifestArgument, destinationArgument] = process.argv.slice(2);
if (!manifestArgument || !destinationArgument)
  throw Error(
    'Usage: node scripts/inspect-engineering-ingestion.mjs RETAINED_REPLAY_MANIFEST OUTPUT_DIRECTORY',
  );
const repository = resolve(import.meta.dirname, '..');
const manifestPath = resolve(manifestArgument);
const destination = await prepareReviewArchiveDirectory(repository, destinationArgument);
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

const revision = 'engineering-ingestion-contract.v3';
const previousContractCheckpoint = join(
  dirname(dirname(manifestPath)),
  'engineering-ingestion-contract-integration-pr86',
  'checkpoint-4f03127',
  'CHATGPT_PRODUCT_INSPECTION.json',
);
const previousContractBytes = await readFile(previousContractCheckpoint);
if (
  hash(previousContractBytes) !==
  'sha256:c1dad65012adb384f55ff88694c5152293d4dd5caa0594c395f7bc96ed6eb698'
)
  throw Error('The accepted engineering-ingestion checkpoint changed.');
const historicalPvReplay = JSON.parse(previousContractBytes).synthetic_pv_voltage.cases.map(
  ({ receipt }) => {
    if (receipt.schema_version !== 'portable-engineering-envelope.v2')
      throw Error('The previous PV checkpoint has an unexpected replay revision.');
    return {
      schema_version: receipt.schema_version,
      digest: replayEngineeringEnvelope(receipt).digest,
    };
  },
);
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
  .filter((line) => line.startsWith('| ') && !/^\| (?:---|Requirement \|)/.test(line))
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
async function fictionalPublication({
  manufacturer,
  model,
  code,
  rows,
  format,
  id,
  host,
  category,
  productRole,
  approvedFields = ['engineering_profile'],
}) {
  const uri = `https://${host}.example.test/specification`;
  const product = {
    '@type': 'Product',
    name: model,
    model,
    sku: code,
    mpn: code,
    ...(format === 'table'
      ? {}
      : {
          additionalProperty: rows.map(([name, value]) => ({
            '@type': 'PropertyValue',
            name,
            value,
          })),
        }),
  };
  const organization = {
    '@type': 'Organization',
    name: manufacturer,
    url: `https://${host}.example.test/`,
  };
  const specifications =
    format === 'table'
      ? `<section><h2>Specifications</h2><table>${rows.map(([name, value]) => `<tr><th>${name}</th><td>${value}</td></tr>`).join('')}</table></section>`
      : '';
  const text = `<html><body><main><h1>${model}</h1>${specifications}</main><script type="application/ld+json">${JSON.stringify(product)}</script><script type="application/ld+json">${JSON.stringify(organization)}</script></body></html>`;
  const bytes = new Uint8Array(Buffer.from(text, 'utf8'));
  const date = '2026-12-13T12:00:00Z';
  const prepared = await prepareProductionIngestReview({
    preparation_revision: revision,
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id,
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
  if (
    prepared.status !== 'review_ready' ||
    !prepared.bridge.candidate ||
    !approvedFields.every((field) => prepared.bridge.candidate.field_evidence[field]?.length)
  )
    throw Error(`The project-authored publication for ${model} failed to compose.`);
  const report = {
    source_uri: uri,
    source_html: text,
    source_digest: hash(bytes),
    preparation_digest: artifactDigest(prepared),
    candidate: prepared.bridge.candidate,
    product_facts: prepared.bridge.facts,
    product_sources: prepared.bridge.sources,
    proposals: prepared.proposals,
    profile: prepared.bridge.candidate.component_data.engineering_profile,
  };
  if (!category) return report;
  // Isolated fictional promotion uses the normal approval, write and separate
  // verification implementation. Real retained-source records stay read-only.
  if (!id.startsWith('fixture.') || !uri.endsWith('.example.test/specification'))
    throw Error('Fictional publication admission requires a fixture-only identity.');
  const isolatedRoot = await mkdtemp(join(destination, '.fictional-canonical-'));
  if (
    dirname(isolatedRoot) !== destination ||
    !basename(isolatedRoot).startsWith('.fictional-canonical-')
  )
    throw Error('Unexpected fictional fixture directory.');
  try {
    const approval = {
      schema_version: '1.0',
      artifact_kind: 'approval',
      id: `approval.${id}`,
      review_package: artifactReference('review_package', prepared.review_package),
      review_package_snapshot: reviewPackageSnapshot(prepared.review_package),
      semantic_snapshot: prepared.review_package.semantic_snapshot,
      reviewer_id: 'reviewer.fictional-handoff',
      decision: 'approved',
      reviewed_at: date,
      promotion_decisions: {
        approved_fields: approvedFields,
        evidence_acknowledged: true,
        product_role: productRole ?? (category === 'solar_panel' ? 'other' : category),
        category,
      },
    };
    const finalization = await finalizeProductionIngest(prepared, approval, {
      destinationRoot: isolatedRoot,
      write: true,
    });
    const origin = { job_id: id, approval, finalization };
    const unverified = await readEngineeringVerificationPreview(isolatedRoot, origin);
    const event = await verifyCanonicalEngineering({
      root: isolatedRoot,
      origin,
      expected_snapshot: unverified.snapshot,
      operator_label: 'Fictional inspection engineering reviewer',
      recorded_at: date,
    });
    const verified = await readEngineeringVerificationPreview(isolatedRoot, origin);
    if (unverified.current || !verified.current)
      throw Error('Fictional verification did not replay.');
    return {
      ...report,
      approval,
      verification_event: event,
      record: verified.record,
      unverified_record: unverified.record,
      profile: verified.record.engineering_profile,
    };
  } finally {
    await rm(isolatedRoot, { recursive: true });
  }
}

const fictionalTrackerPublication = () =>
  fictionalPublication({
    id: 'fixture.tracker-replay',
    host: 'tracker-fixture',
    manufacturer: 'Fictional Array Controls',
    model: 'Current Reference Controller',
    code: 'FAC-15',
    rows: [
      ['PV tracker test-input: terminals', 'fixture-input'],
      ['Tracker test-input: maximum short-circuit current', '15 A'],
    ],
  });

async function fictionalVoltageReceipts() {
  const conditions = 'STC: 25 °C cell temperature; 1000 W/m² irradiance; AM1.5G spectrum';
  const module = await fictionalPublication({
    id: 'fixture.voltage-module',
    host: 'volt-fixture-module',
    manufacturer: 'Fictional River Panels',
    model: 'Trillium Module',
    code: 'TR-30',
    format: 'table',
    category: 'solar_panel',
    rows: [
      [`Open-circuit voltage (${conditions})`, '20 V'],
      [`Vmp (${conditions})`, '17 V'],
      ['Temperature coefficient of Voc', '-0.4 %/K; valid over -20 °C to 70 °C cell temperature'],
      ['Vmp temperature coefficient', '-0.05 V/K (valid for cell temperatures -20 to 70 °C)'],
      ['Voc measurement uncertainty', '2 %'],
      ['Vmp measurement uncertainty', '1 %'],
      ['Maximum module system voltage', '25 V'],
    ],
  });
  const controller = await fictionalPublication({
    id: 'fixture.voltage-controller',
    host: 'volt-fixture-controller',
    manufacturer: 'Fictional Creek Controls',
    model: 'Brook Regulator',
    code: 'BK-31',
    category: 'solar_charge_controller',
    rows: [
      ['Tracker primary: input terminals', 'pv-in'],
      ['Tracker primary: absolute open-circuit voltage', '45 V'],
      ['MPPT primary: operating voltage window (Vmp)', '14 to 21 VDC'],
      ['MPPT primary: startup voltage above battery', '3 V'],
    ],
  });
  // Constants in these expectations are authored independently of the
  // composed profile. At -10 °C, Voc increases 14% from the 25 °C reference
  // and the 2% upper uncertainty yields 23.256 V per module. Outside the
  // published cell-temperature domain, the check must abstain.
  const cases = [
    {
      series_count: 1,
      cell_min_c: -10,
      expected_status: 'ELIGIBLE',
      expected_v: 23.256,
      upper_status: 'ELIGIBLE',
    },
    {
      series_count: 2,
      cell_min_c: -10,
      expected_status: 'BLOCKED',
      expected_v: 46.512,
      upper_status: 'BLOCKED',
    },
    { series_count: 1, cell_min_c: -30, expected_status: 'UNRESOLVED', upper_status: 'UNRESOLVED' },
  ].map((expectation) => {
    const receipt = replayEngineeringEnvelope(
      buildPortableEngineeringEnvelope({
        schema_version: 'engineering-envelope-input.v2',
        profiles: [module.profile, controller.profile],
        pv_controller_record: controller.record,
        pv: {
          controller_id: controller.profile.component_id,
          strings: [
            {
              id: 'fixture-string',
              tracker_id: 'primary',
              terminal_id: 'pv-in',
              module_id: module.profile.component_id,
              series_count: expectation.series_count,
            },
          ],
          cell_min_c: expectation.cell_min_c,
          cell_max_c: 50,
          start_cell_c: 35,
          battery_max_v: 13,
          irradiance_w_m2: 1000,
          spectrum: 'AM1.5G',
          cell_temperature_rationale:
            'Fictional project cell-temperature premises for voltage checks.',
        },
      }),
    );
    const check = receipt.result.checks.find((item) => item.code === 'absolute_cold_voc');
    const upper = receipt.result.checks.find((item) => item.code === 'operating_upper_voltage');
    const matched =
      check?.status === expectation.expected_status &&
      (expectation.expected_v === undefined
        ? check.actual === undefined
        : // IEEE-754 arithmetic need only agree to one microvolt in this receipt.
          Math.abs(check.actual - expectation.expected_v) < 0.000001);
    if (
      !matched ||
      upper?.status !== expectation.upper_status ||
      (expectation.expected_v !== undefined && check.limit !== 45)
    )
      throw Error('The fictional PV voltage receipt did not match its independent premise.');
    return { expectation, matched, check, upper, receipt };
  });
  return { module, controller, cases };
}

async function fictionalBatteryReceipt() {
  const product = await fictionalPublication({
    id: 'fixture.thermal-battery',
    host: 'thermal-fixture-battery',
    manufacturer: 'Fictional Battery Works',
    model: 'CW-30',
    code: 'CW-30',
    category: 'battery',
    rows: [
      ['Permitted cell temperature while charging', '5 to 45 °C; after heating'],
      ['Charge BMS low-temperature cutoff at cell', 'Trip at -4 °C; resume at 7 °C'],
    ],
  });
  const input = {
    requirements: {},
    architecture: {
      installation: { component_instances: [{ id: 'pack', component_id: product.record.id }] },
    },
  };
  const cases = [
    [
      'at lower endpoint',
      5,
      'battery_cell',
      'after_heating',
      true,
      'battery_temperature_range',
      'ELIGIBLE',
    ],
    [
      'below lower endpoint',
      4,
      'battery_cell',
      'after_heating',
      true,
      'battery_temperature_range',
      'BLOCKED',
    ],
    [
      'ambient reading',
      10,
      'ambient',
      'after_heating',
      true,
      'battery_temperature_location_unknown',
      'UNRESOLVED',
    ],
    [
      'heater state unestablished',
      10,
      'battery_cell',
      'not_after_heating',
      true,
      'battery_heating_context_unknown',
      'UNRESOLVED',
    ],
    [
      'approval and write without verification',
      10,
      'battery_cell',
      'after_heating',
      false,
      'battery_temperature_source_unknown',
      'UNRESOLVED',
    ],
  ].map(([label, value_c, measurement_point, heater_state, verified, code, expected]) => {
    const receipt = bindInstalledOperating(
      input,
      [verified ? product.record : product.unverified_record],
      {
        version: 'installed-operating-scenario.v1',
        uses: [
          {
            instance_id: 'pack',
            battery: {
              operation: 'charge',
              heater_state,
              requires_bms_recovery: true,
              temperature: {
                value_c,
                measurement_point,
                rationale: 'Independent fictional installation premise',
              },
            },
          },
        ],
      },
    );
    const check = receipt.checks.find((item) => item.code === code);
    if (
      check?.status !== expected ||
      receipt.checks.find((item) => item.code === 'bms_recovery_unmodeled')?.status !== 'UNRESOLVED'
    )
      throw Error(`Fictional battery check differs from the independent premise for ${label}.`);
    return { label, expected, check, receipt };
  });
  return { product, cases };
}

async function fictionalDependencyReceipt() {
  const product = await fictionalPublication({
    id: 'fixture.communications-mounting-kit',
    host: 'communication-kit-fixture',
    manufacturer: 'Fictional Ridge Controls',
    model: 'Ridge Installation Pack',
    code: 'RP-70',
    category: 'other',
    approvedFields: ['engineering_profile', 'installation_requirements'],
    rows: [
      ['Mounting orientation upright', 'Body axes xyz; permitted surface: bulkhead'],
      ['Clearance for upright: ventilation', 'Before 0, 0, 15 mm; after 0, 0, 30 mm; required'],
      ['Kit includes BK-14', '2 supplied'],
      ['Assembled weight basis', 'Includes kit contents'],
      [
        'Communication accessory required for remote monitoring',
        '1 x Summit Electrics, model Network Bridge, order code NB-18; hardware revision R2; protocol LinkBus/2',
      ],
    ],
  });
  const peer = {
    component_id: 'summit-electrics.nb-18',
    model: 'Network Bridge',
    revision: 'R2',
    protocol: 'LinkBus/2',
    count: 1,
  };
  const cases = [
    ['exact published dependency', [peer], 'assembly_protocol', 'ELIGIBLE'],
    ['wrong protocol', [{ ...peer, protocol: 'LinkBus/1' }], 'assembly_protocol', 'BLOCKED'],
    [
      'wrong peer model',
      [{ ...peer, model: 'Network Bridge Plus' }],
      'assembly_identity_count',
      'BLOCKED',
    ],
    ['dependency absent', [], 'assembly_member_missing', 'UNRESOLVED'],
  ].map(([label, installed_modules, code, expected]) => {
    const receipt = replayEngineeringEnvelope(
      buildPortableEngineeringEnvelope({
        schema_version: 'engineering-envelope-input.v1',
        profiles: [product.profile],
        operating: {
          component_id: product.profile.component_id,
          mode: 'remote-monitoring',
          demands: [],
          installed_modules,
        },
      }),
    );
    const check = receipt.result.checks.find((item) => item.code === code);
    if (check?.status !== expected || receipt.result.installation_safety !== 'not_evaluated')
      throw Error(`Fictional dependency check differs from the independent premise for ${label}.`);
    return { label, expected, check, receipt };
  });
  return { product, cases };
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
const outputNames = [
  'CHATGPT_PRODUCT_INSPECTION.md',
  'CHATGPT_PRODUCT_INSPECTION.json',
  'CHATGPT_PRODUCT_INSPECTION.manifest.json',
];
// Check the run before creating any fixture directories. The final exclusive
// writes still guard all output files and the manifest remains the last write.
await prepareReviewArchiveDirectory(repository, destination, { create: true });
for (const file of outputNames) {
  const target = join(destination, file);
  const existing = await lstat(target).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) throw Error(`Inspection output already exists: ${target}`);
}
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
  synthetic_pv_voltage: await fictionalVoltageReceipts(),
  synthetic_battery_operating: await fictionalBatteryReceipt(),
  synthetic_communications_dependency: await fictionalDependencyReceipt(),
  historical_pv_envelope_replay: historicalPvReplay,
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
  'The JSON also contains fictional publication, isolated admission, verification and consumer receipts for PV operating voltage, battery charging temperature and a communications accessory dependency.',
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
    [previousContractCheckpoint, previousContractBytes],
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
const files = {
  ...outputTexts,
  'CHATGPT_PRODUCT_INSPECTION.manifest.json': json(packageManifest),
};
for (const [file, content] of Object.entries(files)) {
  await prepareReviewArchiveDirectory(repository, destination);
  await writeFile(join(destination, file), content, { flag: 'wx' });
}
