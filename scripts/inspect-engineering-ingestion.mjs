import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { lstat, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { brotliCompressSync, constants as zlibConstants, gunzipSync } from 'node:zlib';
import { parse } from 'yaml';
import { prepareReviewArchiveDirectory } from './project-review-archive.mjs';
import {
  artifactDigest,
  artifactReference,
  auditProductionIngestCoverage,
  bindProductionSupply,
  canonicalInteractionRelationshipSnapshot,
  compareProductionCandidateToCanonical,
  finalizeProductionIngest,
  prepareProductionIngestReview,
  productionPreparationCounts,
  projectAuthoredComponent,
  proposeCanonicalInteractionRelationship,
  readEngineeringVerificationPreview,
  reviewPackageSnapshot,
  verifyCanonicalEngineering,
  verifiedInstalledCoverageCheck,
  writeCanonicalInteractionRelationship,
} from '../packages/ingestion/dist/index.js';
import { deserializeJob } from '../packages/ingestion-runtime/dist/codec.js';
import { validateComponentLibraryRecord } from '../packages/engineering-core/dist/component-library.js';
import {
  evaluateInstalledSystem,
  evaluateInstalledSourceDrafts,
  replayEngineeringPassport,
  replayInstalledSourceDrafts,
} from '../packages/engineering-core/dist/engineering-passport.js';
import {
  buildPortableEngineeringEnvelope,
  replayEngineeringEnvelope,
} from '../packages/engineering-core/dist/engineering-envelope-replay.js';
import { bindInstalledOperating } from '../packages/engineering-core/dist/installed-operating-bridge.js';
import { evaluateCanonicalBatteryChargeAcceptance } from '../packages/engineering-core/dist/canonical-battery-charge.js';
import {
  acOperatingFlow,
  planAcPoint,
} from '../packages/engineering-core/dist/ac-design-operating.js';
import { planWithFittedAcLoss } from '../packages/engineering-core/dist/ac-fitted-operation.js';
import {
  acInstallationInventory,
  acPointConductor,
  acSegmentConductors,
  acStockConductor,
  acTerminal,
  qualifiedAcProfile,
} from '../packages/engineering-core/dist/ac-design-fitting.js';
import { dcFaultQualification } from '../packages/engineering-core/dist/installed-circuit.js';
import { compareTimeCurrentSelectivity } from '../packages/engineering-core/dist/protective-device-time-current.js';
import { hasCurrentCanonicalVerification } from '../packages/engineering-core/dist/canonical-verification.js';
import { evaluateInstalledInteraction } from '../packages/engineering-core/dist/installed-interaction-evaluation.js';
import { interpretInstalledCommunicationSystem } from '../packages/engineering-core/dist/installed-communication-interpretation.js';
import { evaluateInstalledCommunicationRequirements } from '../packages/engineering-core/dist/installed-communication-requirements.js';
import { captiveKeyStates } from '../packages/engineering-core/dist/circuit-demand-evidence.js';
import { qualifyAcCoordination } from '../packages/engineering-core/dist/ac-inverter-coordination.js';
import {
  exactPvInputChecks,
  pvControllerOperating,
} from '../packages/engineering-core/dist/pv-controller-operating.js';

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

const revision = 'engineering-ingestion-contract.v5';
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
const continuationCheckpoint = join(
  dirname(previousContractCheckpoint),
  '..',
  'continuation-5ab8b8d',
  'CHATGPT_PRODUCT_INSPECTION.json',
);
const continuationBytes = await readFile(continuationCheckpoint);
if (
  hash(continuationBytes) !==
  'sha256:f541c2735b87d1348185bab41430be66f307cc6b8b5a704bba929c34f4740c17'
)
  throw Error('The accepted engineering-ingestion continuation changed.');
const comparisonCheckpoints = [
  ['4f03127', JSON.parse(previousContractBytes)],
  ['5ab8b8d', JSON.parse(continuationBytes)],
];
const acceptedPreservationPath = join(dirname(manifestPath), 'accepted-preservation.json');
const acceptedSystemCPath = join(
  dirname(manifestPath),
  'accepted-system-c-exact-request-replays.json',
);
const acceptedPreservationBytes = await readFile(acceptedPreservationPath);
const acceptedSystemCBytes = await readFile(acceptedSystemCPath);
if (
  hash(acceptedPreservationBytes) !==
    'sha256:cd16b463a0d5bec59733205b6c0e1dde86ed0ac050f08714b0ea9f2356e42837' ||
  hash(acceptedSystemCBytes) !==
    'sha256:ba1c185430be5cf03052c92e7fd8e178dab311c171fa9dc03bca9911d4cc20ec'
)
  throw Error('Accepted preservation or System C evidence changed.');

async function preserveAcceptedInputs() {
  const accepted = JSON.parse(acceptedPreservationBytes);
  const rawIdentity = async (file) => {
    const digest = createHash('sha256');
    let bytes = 0;
    for await (const chunk of createReadStream(file)) {
      bytes += chunk.length;
      digest.update(chunk);
    }
    return { bytes, sha256: digest.digest('hex') };
  };
  for (const entry of accepted.canonical_current) {
    const catalogEntry = canonicalRecords.find(({ sha256 }) => sha256 === entry.raw_identity);
    const raw = await rawIdentity(entry.file);
    const history = catalogEntry?.record.engineering_verification_history ?? [];
    if (
      !catalogEntry ||
      `sha256:${raw.sha256}` !== entry.raw_identity ||
      (entry.verified && history.at(-1)?.id !== entry.event_id)
    )
      throw Error(`Canonical identity or verification history changed: ${basename(entry.file)}`);
  }
  for (const entry of accepted.unchanged_ingestion_envelopes) {
    const raw = await rawIdentity(entry.file);
    if (raw.bytes !== entry.byte_length || raw.sha256 !== entry.raw_sha256)
      throw Error(`Durable ingestion envelope changed: ${basename(entry.file)}`);
  }
  for (const entry of new Map(accepted.gzip_identities.map((item) => [item.path, item])).values()) {
    const raw = await rawIdentity(entry.path);
    if (`sha256:${raw.sha256}` !== entry.compressed_sha256)
      throw Error(`Archived compressed bytes changed: ${basename(entry.path)}`);
  }
  const exactRequests = JSON.parse(acceptedSystemCBytes).systemC.map(
    ({ id, passport, request_digest }) => {
      const replay = replayEngineeringPassport(
        passport,
        passport.component_bindings.map(({ record }) => record),
      );
      if (!replay.ok || replay.passport.passport_digest !== passport.passport_digest)
        throw Error(`Accepted System C Passport did not replay: ${id}`);
      return { id, request_digest, passport_digest: replay.passport.passport_digest };
    },
  );
  return {
    canonical_raw_identities_checked: accepted.canonical_current.length,
    canonical_verification_histories_checked: accepted.canonical_current.filter(
      (entry) => entry.verified,
    ).length,
    ingestion_envelope_raw_identities_checked: accepted.unchanged_ingestion_envelopes.length,
    compressed_unique_identities_checked: accepted.compressed_unique_count,
    system_c_exact_requests: exactRequests,
    sealed_phase4_phase5_pairs: accepted.sealed_phase4_phase5_pairs.length,
    sealed_installed_and_protection_traces: accepted.sealed_installed_and_protection_traces.length,
    historical_v11_exception: accepted.historical_v11_exception,
  };
}
const records = [];
const engineeringReceipts = [];
const contractPath = join(repository, 'docs', 'MANUFACTURER_INGESTION_RECONCILIATION.md');
const contractDocument = await readFile(contractPath, 'utf8');
const consumerAuditPath = join(repository, 'docs', 'ENGINEERING_PRODUCT_CONTRACT_AUDIT.md');
const consumerAudit = await readFile(consumerAuditPath, 'utf8');
const contractSection = contractDocument
  .split('### Production contract alignment')[1]
  ?.split('## Representative source reconciliation')[0]
  ?.trim();
if (!contractSection) throw Error('The repository contract alignment section is missing.');
const [ledgerSection, auditAndCohort] = contractSection.split(
  '### Production consumer authority audit',
);
if (!auditAndCohort) throw Error('The production consumer and publication audit is missing.');
const requirements = ledgerSection
  .split(/\r?\n/)
  .filter((line) => line.startsWith('| ') && !/^\| (?:---|Requirement \|)/.test(line))
  .map((line) => {
    const [
      requirement,
      owner_and_units,
      canonical_and_consumer,
      ingestion_and_review,
      coverage,
      disposition,
    ] = line
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim());
    return {
      requirement,
      owner_and_units,
      canonical_and_consumer,
      ingestion_and_review,
      coverage,
      ...(disposition ? { disposition } : {}),
    };
  });

function currentAuditRows(heading, fields) {
  const section = consumerAudit.split(heading)[1]?.split(/\r?\n#{1,3} /)[0];
  const lines = section
    ?.split(/\r?\n/)
    .filter((line) => line.startsWith('| '))
    .slice(2);
  if (!lines?.length) throw Error('The current engineering audit section is missing: ' + heading);
  return lines.map((line) => {
    const cells = line
      .slice(1, -1)
      .split('|')
      .map((item) => item.trim());
    if (cells.length !== fields.length || cells.some((item) => !item))
      throw Error('The current engineering audit has an incomplete row: ' + line);
    return Object.fromEntries(fields.map((field, i) => [field, cells[i]]));
  });
}

const currentRequirementAccounting = {
  families: currentAuditRows('## Product-owned input families', [
    'capability',
    'canonical_members',
    'production_consumer',
    'ordinary_source_path',
    'current_members',
  ]),
  fitted_members: currentAuditRows('### Fitted evidence added after the V4 ledger', [
    'member',
    'verified_execution',
    'remaining_boundary',
    'current_members',
  ]),
};

const closureMembers = currentAuditRows('### Current members', [
  'id',
  'requirement',
  'category',
  'consumer',
  'canonical_representation',
  'source_contract',
  'composition_and_admission',
  'approval_and_verification',
  'execution_or_boundary',
]).map(({ category, ...member }) => {
  if (!/^[1-6]$/.test(category)) throw Error('Unclassified engineering contract: ' + member.id);
  return { ...member, category: Number(category) };
});
const legacyClosure = currentAuditRows('### Historical requirement crosswalk', [
  'requirement',
  'current_members',
]);
const closureIds = new Set(closureMembers.map(({ id }) => id));
const historicalRequirementNames = new Set(requirements.map(({ requirement }) => requirement));
if (
  closureIds.size !== closureMembers.length ||
  historicalRequirementNames.size !== requirements.length ||
  legacyClosure.length !== requirements.length ||
  new Set(legacyClosure.map(({ requirement }) => requirement)).size !== legacyClosure.length ||
  legacyClosure.some(({ requirement }) => !historicalRequirementNames.has(requirement))
)
  throw Error('The current engineering closure must reconcile each historical requirement once.');

for (const row of [
  ...legacyClosure,
  ...currentRequirementAccounting.families,
  ...currentRequirementAccounting.fitted_members,
]) {
  const ids = row.current_members.split(', ');
  if (new Set(ids).size !== ids.length || ids.some((id) => !closureIds.has(id)))
    throw Error(
      'The engineering audit refers to a missing or repeated member: ' + row.current_members,
    );
  row.current_members = ids;
}

const engineeringClosure = {
  members: closureMembers,
  historical_crosswalk: legacyClosure,
  category_four_members: closureMembers
    .filter(({ category }) => category === 4)
    .map(({ id }) => id),
};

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
  approveQualifiedValues = false,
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
  ) {
    const holds =
      prepared.status === 'review_ready'
        ? prepared.proposals.flatMap((proposal) =>
            approvedFields.includes(proposal.target)
              ? prepared.bridge.non_projected
                  .filter((item) => item.proposal_id === proposal.id)
                  .map((item) => `${proposal.target}: ${item.reason}`)
              : [],
          )
        : [];
    throw Error(
      `The project-authored publication for ${model} failed to compose approved fields. Available: ${prepared.status === 'review_ready' ? Object.keys(prepared.bridge.candidate?.field_evidence ?? {}).join(', ') : prepared.status}. ${holds.join(', ')}`,
    );
  }
  const report = {
    source_uri: uri,
    source_html: text,
    source_digest: hash(bytes),
    preparation_digest: artifactDigest(prepared),
    candidate: prepared.bridge.candidate,
    product_facts: prepared.bridge.facts,
    qualified_facts: prepared.qualified_facts,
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
        ...(approveQualifiedValues
          ? {
              approved_qualified_value_ids: (
                prepared.bridge.candidate.component_data.qualified_values ?? []
              ).map(({ id }) => id),
            }
          : {}),
        evidence_acknowledged: true,
        product_role: productRole ?? (category === 'solar_panel' ? 'other' : category),
        category,
      },
    };
    const finalization = await finalizeProductionIngest(prepared, approval, {
      destinationRoot: isolatedRoot,
      write: true,
    });
    if (finalization.write_result.status !== 'written')
      throw Error(
        `Fictional admission of ${model} did not write: ${JSON.stringify(finalization.promotion.result.issues ?? finalization.write_result.issues)}`,
      );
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

async function fictionalMeterScheduleReceipt() {
  const monitor = await fictionalPublication({
    id: 'fixture.bracken-monitor',
    host: 'fixture-bracken-monitor',
    manufacturer: 'Fictional Bracken Instruments',
    model: 'Bracken Status and Telemetry Meter',
    code: 'BT-90',
    format: 'table',
    category: 'monitor',
    productRole: 'monitor',
    approvedFields: ['ports'],
    approveQualifiedValues: true,
    rows: [
      ['DC input power port service', '18 to 32 VDC'],
      ['Power draw while the unit is active', '6 W @ 24 V DC'],
      ['Power consumption in device mode standby', '2 W @ 24 V DC'],
      ['Power draw display off', '3 W @ 24 V DC'],
      ['Power consumption for the quiescent unit', '1.5 W @ 24 V DC'],
    ],
  });
  const values = monitor.record.qualified_values;
  const controller = await fictionalPublication({
    id: 'fixture.bracken-controller',
    host: 'fixture-bracken-controller',
    manufacturer: 'Fictional Bracken Instruments',
    model: 'Bracken Charge Controller',
    code: 'BC-91',
    format: 'table',
    category: 'solar_charge_controller',
    approvedFields: ['ports'],
    approveQualifiedValues: true,
    rows: [
      ['DC input power port service', '18 to 32 VDC'],
      ['Power consumption while the unit is idle', '4 W @ 24 V DC'],
      ['Power draw in device mode off', '0.5 W @ 24 V DC'],
    ],
  });
  const controllerState = (state) =>
    controller.record.qualified_values?.find(
      ({ qualifiers }) => qualifiers.operating_state === state,
    );
  const active = values.find(({ qualifiers }) => qualifiers.operating_state === 'active');
  const standby = values.find(({ qualifiers }) => qualifiers.operating_state === 'standby');
  const display = values.find(({ qualifiers }) => qualifiers.display?.state === 'off');
  const quiescent = values.find(({ qualifiers }) => qualifiers.measurement_basis === 'quiescent');
  const cases = [
    ['two hours of active telemetry', 'active', active, 2, 24, 12, 'satisfied'],
    ['three hours of standby', 'standby', standby, 3, 24, 6, 'satisfied'],
    ['two hours of source-scoped quiescent draw', 'quiescent', quiescent, 2, 24, 3, 'satisfied'],
    [
      'display off leaves device standby unknown',
      'standby',
      display,
      3,
      24,
      undefined,
      'unresolved',
    ],
    [
      'standby observation at a different supply',
      'standby',
      standby,
      3,
      28,
      undefined,
      'unresolved',
    ],
    ['controller device idle', 'idle', controllerState('idle'), 2, 24, 8, 'satisfied', controller],
    ['controller device off', 'off', controllerState('off'), 2, 24, 1, 'satisfied', controller],
    [
      'controller idle offered as off',
      'off',
      controllerState('idle'),
      2,
      24,
      undefined,
      'unresolved',
      controller,
    ],
  ].map(
    ([
      label,
      state,
      assertion,
      hours,
      nominal_voltage_v,
      wattHours,
      expected,
      product = monitor,
    ]) => {
      if (!assertion)
        throw Error('The fictional Bracken power publication was not fully admitted.');
      const passport = evaluateInstalledSystem(
        {
          architecture: {
            installation: {
              schema_version: '1.0.0',
              id: 'fixture.bracken-installation',
              name: 'Bracken time-budget installation',
              status: 'selected',
              component_instances: [
                { id: 'meter', component_id: product.record.id, status: 'selected' },
              ],
            },
            power_topology: {
              domains: [{ id: 'house', kind: 'dc', nominal_voltage_v }],
              bindings: [
                {
                  id: 'meter.service',
                  instance_id: 'meter',
                  port_id: 'service',
                  domain_id: 'house',
                },
              ],
              edges: [{ id: 'feed', kind: 'wire', from: 'house', to: 'meter.service' }],
            },
          },
          requirements: {
            id: 'fixture.bracken-time-budget',
            house_domain_id: 'house',
            supplies: [],
            battery_banks: [],
            load_states: [
              {
                id: 'schedule',
                binding_id: 'meter.service',
                state,
                duration_hours: hours,
                power: {
                  kind: 'component',
                  qualified_value_id: assertion.id,
                  context: assertion.qualifiers,
                },
              },
            ],
          },
          assumptions: [
            {
              id: 'fixture.bracken-schedule',
              origin: 'project',
              statement:
                'The independent operating schedule specifies the device state and measured supply.',
            },
          ],
        },
        [product.record],
      );
      const decision = passport.decisions.find(({ id }) => id === 'load-state:schedule');
      if (decision?.status !== expected || decision.output.energyWh !== wattHours)
        throw Error(
          `Fictional metering schedule differs for ${label}: ${JSON.stringify(decision)}`,
        );
      return { label, expected, watt_hours: wattHours ?? null, decision, passport };
    },
  );
  return { monitor, controller, cases, installation_safety: 'not_evaluated' };
}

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
      [`Isc (${conditions})`, '5 A'],
      [`Imp (${conditions})`, '4.5 A'],
      [`Pmax (${conditions})`, '75 W'],
      ['Temperature coefficient of Voc', '-0.4 %/K; valid over -20 °C to 70 °C cell temperature'],
      ['Vmp temperature coefficient', '-0.05 V/K'],
      ['Vmp coefficient cell temperature validity range', '-20 to 70 °C'],
      ['Isc temperature coefficient', '0.04 %/K; valid over -20 °C to 70 °C cell temperature'],
      ['Imp temperature coefficient', '0.03 %/K; valid over -20 °C to 70 °C cell temperature'],
      ['Pmax temperature coefficient', '-0.39 %/K; valid over -20 °C to 70 °C cell temperature'],
      ['Voc measurement uncertainty', '2 %'],
      ['Vmp measurement uncertainty', '1 %'],
      ['Pmax measurement uncertainty', '1 %'],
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
    approvedFields: ['engineering_profile', 'ports', 'capabilities', 'power_paths'],
    rows: [
      ['DC input power port pv-in', '12 to 28 VDC'],
      ['DC output power port battery', '10 to 15 VDC'],
      ['DC input port pv-in: maximum operating current', '12 A'],
      ['DC input port pv-in: maximum operating power', '150 W'],
      ['DC output port battery: maximum operating current', '10 A'],
      ['DC output port battery: maximum operating power', '115 W'],
      ['PV input port pv-in: maximum open-circuit voltage', '30 VDC'],
      ['Solar conversion path tracking', 'From pv-in to battery'],
      ...[
        ['input voltage range', '12 to 28 VDC'],
        ['output voltage range', '10 to 15 VDC'],
        ['maximum input current', '12 A'],
        ['maximum input power', '150 W'],
        ['maximum output current', '10 A'],
        ['maximum output power', '115 W'],
        ['fixed efficiency', '94%'],
        ['mode', 'Charge'],
      ].map(([label, value]) => ['Solar conversion path tracking: ' + label, value]),
      ['Tracker primary: input terminals', 'pv-in'],
      ['Tracker primary: absolute open-circuit voltage', '45 V'],
      ['MPPT primary: operating voltage window (Vmp)', '14 to 21 VDC'],
      ['MPPT primary: startup voltage above battery', '3 V'],
      [
        'MPPT primary: maximum array reference power',
        '100 W for 12 V battery class; clipping permitted',
      ],
      ['MPPT primary: terminal pv-in maximum short-circuit current', '9 A'],
      ['MPPT primary: terminal pv-in maximum operating current', '8 A'],
      ['PV controller: maximum aggregate input power', '120 W'],
      ['PV controller: output power clipping', 'Power clipping permitted'],
      ['PV controller: maximum battery backfeed current', '0 A'],
      ['PV controller: tracker electrical isolation', 'Tracker inputs electrically common'],
    ],
  });
  const port = controller.record.ports?.find(({ id }) => id === 'pv-in');
  const controllerLimits = controller.record.engineering_profile.pv_controller_limits;
  const moduleCoefficients = module.record.engineering_profile.pv.coefficients;
  if (
    !['voc', 'vmp', 'isc', 'imp', 'pmax'].every(
      (quantity) =>
        moduleCoefficients[quantity]?.cell_domain_c.min === -20 &&
        moduleCoefficients[quantity]?.cell_domain_c.max === 70,
    ) ||
    port?.pv_input_limits?.maximum_open_circuit_v !== 30 ||
    Object.hasOwn(port.pv_input_limits, 'maximum_short_circuit_a') ||
    controllerLimits?.maximum_battery_backfeed_a.value !== 0 ||
    controllerLimits.tracker_inputs_isolated.value !== false ||
    Object.hasOwn(controllerLimits, 'maximum_total_isc_a')
  )
    throw Error('Fictional PV controller omitted a published limit or inferred an unknown bound.');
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
    const scenario = {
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
      battery_nominal_v: 12,
      battery_max_v: 13,
      irradiance_w_m2: 1000,
      spectrum: 'AM1.5G',
      current_upper_factors: {
        isc: 1.15,
        imp: 1.1,
        rationale:
          'Independent project current factors for the exact short-circuit and operating points.',
      },
      cell_temperature_rationale: 'Fictional project cell-temperature premises for voltage checks.',
    };
    const receipt = replayEngineeringEnvelope(
      buildPortableEngineeringEnvelope({
        schema_version: 'engineering-envelope-input.v2',
        profiles: [module.profile, controller.profile],
        pv_controller_record: controller.record,
        pv: scenario,
      }),
    );
    const check = receipt.result.checks.find((item) => item.code === 'absolute_cold_voc');
    const upper = receipt.result.checks.find((item) => item.code === 'operating_upper_voltage');
    const moduleSystem = receipt.result.checks.find(
      (item) => item.code === 'module_system_voltage',
    );
    const terminalShort = receipt.result.checks.find(
      (item) => item.code === 'terminal_short_circuit_current',
    );
    const terminalOperating = receipt.result.checks.find(
      (item) => item.code === 'terminal_operating_current',
    );
    const referencePower = receipt.result.calculations.find(
      (item) => item.id === 'primary.reference_power',
    );
    const inputChecks = exactPvInputChecks(
      controller.record,
      {
        id: 'fixture-string',
        module_id: module.record.id,
        series_count: expectation.series_count,
        tracker_id: 'primary',
        terminal_id: 'pv-in',
      },
      receipt.result.checks,
      receipt.result.calculations,
      0,
    );
    const physicalVoltage = inputChecks.find(({ code }) => code === 'exact_input_absolute_voc');
    const physicalCurrent = inputChecks.find(({ code }) => code === 'exact_input_short_circuit');
    const operating = pvControllerOperating(
      controller.record,
      controllerLimits,
      scenario,
      receipt.result.checks,
      12,
      true,
    );
    const matched =
      check?.status === expectation.expected_status &&
      (expectation.expected_v === undefined
        ? check.actual === undefined
        : // IEEE-754 arithmetic need only agree to one microvolt in this receipt.
          Math.abs(check.actual - expectation.expected_v) < 0.000001);
    if (
      !matched ||
      upper?.status !== expectation.upper_status ||
      moduleSystem?.status !== expectation.expected_status ||
      physicalVoltage?.status !== expectation.expected_status ||
      physicalCurrent?.status !== 'UNRESOLVED' ||
      terminalShort?.status !== 'ELIGIBLE' ||
      Math.abs(terminalShort.actual - 5.75) > 0.000001 ||
      terminalOperating?.status !== 'ELIGIBLE' ||
      Math.abs(terminalOperating.actual - 4.95) > 0.000001 ||
      Math.abs((referencePower?.value ?? Infinity) - 75.75 * expectation.series_count) > 0.000001 ||
      (expectation.series_count === 1 &&
        expectation.expected_status === 'ELIGIBLE' &&
        operating.status !== 'satisfied') ||
      (expectation.expected_v !== undefined && moduleSystem.limit !== 25) ||
      (expectation.expected_v !== undefined && check.limit !== 45)
    )
      throw Error('The fictional PV voltage receipt did not match its independent premise.');
    return {
      expectation,
      matched,
      check,
      upper,
      module_system_voltage: moduleSystem,
      terminal_short_circuit_current: terminalShort,
      terminal_operating_current: terminalOperating,
      reference_power: referencePower,
      inputChecks,
      operating,
      receipt,
    };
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
      ['Battery / cell charge range', '5°C to 45°C / 41°F to 113°F after heating'],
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

async function fictionalHardChargeReceipt() {
  const product = await fictionalPublication({
    id: 'fixture.hard-charge-battery',
    host: 'fen-storage-fixture',
    manufacturer: 'Fictional Fen Storage',
    model: 'Fen Storage Pack',
    code: 'FS-18',
    category: 'battery',
    approvedFields: [
      'electrical.nominal_voltage_v',
      'battery.nominal_capacity_ah',
      'battery.charge_current.maximum_continuous_a',
      'battery.charging_voltage_range_v',
      'conditional_engineering',
      'ports',
    ],
    rows: [
      ['Product Role', 'Battery'],
      ['Nominal battery voltage', '24 V'],
      ['Nominal battery capacity', '80 Ah'],
      ['Maximum continuous charge current', '45 A'],
      ['Battery charging voltage range', '22 to 28 VDC'],
      ['Continuous discharge current', '90 A'],
      ['Peak discharge current', '130 A for 15 seconds'],
      ['Recommended charging current', '40 A'],
      ['Maximum batteries in series', '1'],
      ['Maximum units in parallel', '1'],
      ['DC bidirectional power port terminal', '20 to 29 VDC'],
    ],
  });
  const sourceCapability = {
    currentA: 70,
    powerW: 1680,
    totalResolved: true,
    sourceIds: ['charger'],
  };
  const chargingScenario = {
    scenarioId: 'project-charger-capability',
    batteryVoltageV: 24,
    severity: 'PASS',
    code: 'charging_sources.pass',
    message: 'Independent fictional fitted charger capability.',
    installedCapability: sourceCapability,
    activeConfiguredCapability: sourceCapability,
    availableCapability: sourceCapability,
    contributingSources: [],
    inactiveSources: [],
    unresolvedSources: [],
    invalidSources: [],
    issues: [],
  };
  const operatingPoint = {
    bus_voltage_v: 24,
    source_dispatched_w: 1200,
    load_bus_w: 240,
    battery_current_limit_a: 60,
    charge_enabled: true,
    active_source_ids: ['charger'],
    control: {
      version: 'shared-charging-control.v1',
      assumption_id: 'project-charge-feedback',
      bank_id: 'battery',
      coordination: 'battery_current_feedback',
      load_step_response: 'confirmed',
      bms_response: 'confirmed',
      intervals: [],
      sources: [
        {
          source_id: 'charger',
          voltage_target_v: 27,
          stage: 'bulk',
          reverse_current_blocking: 'confirmed',
        },
      ],
    },
  };
  const fittedBasis = {
    assumption_id: 'project.fen-battery-fit',
    instance_id: 'battery',
    members: [
      {
        unit_id: 'fitted-fen-pack',
        component_id: product.record.id,
        publication_applicability: 'confirmed',
        observed_terminal_voltage_v: 24,
      },
    ],
    charge: {
      version: 'conditional-battery-charge.v1',
      operating_envelope: 'established',
      observed_terminal_voltage_v: 24,
    },
  };
  const cases = [
    [
      '40 A after deducting the project load',
      product.record,
      operatingPoint,
      'battery.charge_acceptance.pass',
      40,
    ],
    [
      '50 A with the load removed',
      product.record,
      { ...operatingPoint, load_bus_w: 0 },
      'battery.charge_acceptance.maximum_continuous_exceeded',
      undefined,
    ],
    [
      'control response unavailable',
      product.record,
      { ...operatingPoint, control: undefined },
      'battery.charge_acceptance.unresolved',
      undefined,
    ],
    [
      'publication approved and written',
      product.unverified_record,
      operatingPoint,
      'battery.charge_acceptance.unresolved',
      undefined,
    ],
  ].map(([label, component, point, code, usableA]) => {
    const input = {
      component,
      instanceId: 'battery',
      selectedTopology: { seriesCount: 1, parallelCount: 1 },
      chargingScenario,
      operatingPoint: point,
      fittedBasis,
    };
    const result = evaluateCanonicalBatteryChargeAcceptance(input);
    if (result.code !== code || result.usableContinuousChargeA !== usableA)
      throw Error(
        `Fictional hard charge result differs from the independent premise for ${label}. Observed ${result.code}, ${result.usableContinuousChargeA ?? 'withheld'} A. ${result.unresolvedFacts.join(' ')}`,
      );
    return { label, expected: { code, usable_continuous_a: usableA ?? null }, input, result };
  });
  return { installation_safety: 'not_evaluated', product, cases };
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

async function fictionalProcurementReceipt() {
  const product = await fictionalPublication({
    id: 'fixture.kit-allocation',
    host: 'fen-kits-fixture',
    manufacturer: 'Fictional Fen Equipment',
    model: 'Fit Pack',
    code: 'FP-30',
    category: 'other',
    approvedFields: ['dimensions_mm', 'installation_requirements'],
    rows: [
      ['Outer dimensions (h x w x d)', '100 x 80 x 30 mm'],
      ['Mounting position upright', 'Body axes xyz; permitted surface: bulkhead'],
      ['Clearance for upright: ventilation', 'Before 0, 0, 10 mm; after 0, 0, 20 mm; required'],
      [
        'Required mounting hardware clip',
        '1 required; manufacturer Fictional Fen Equipment; model Mount Clip; order code MC-10',
      ],
      ['Kit includes MC-10', '2 supplied; manufacturer Fictional Fen Equipment; model Mount Clip'],
      ['Kit weight basis', 'Includes all included parts'],
    ],
  });
  const owner = 'panel';
  const assumedClipCode = 'fictional-fen-equipment.mc-10';
  const plan = {
    version: 'proposed-installation.v2',
    id: 'fictional-equipment-placement',
    assumption_id: 'project.floor-layout',
    locations: [
      {
        id: 'equipment-bay',
        surface_kind: 'bulkhead',
        volume: { origin_mm: [0, 0, 0], size_mm: [200, 200, 180] },
        obstructions: [],
      },
    ],
    placements: [
      {
        instance_id: owner,
        component_id: product.record.id,
        location_id: 'equipment-bay',
        orientation_id: 'upright',
        origin_mm: [0, 0, 20],
      },
    ],
    fixed_placements: [],
    routes: [],
    terminations: [],
    settings: [],
    fitted_parts: [
      {
        owner_instance_id: owner,
        requirement_id: 'clip',
        component_id: assumedClipCode,
        quantity: 1,
        included_from: { owner_instance_id: owner, constituent_id: 'MC-10' },
      },
    ],
    purchasing: [],
    commissioning: [],
  };
  const cases = [
    ['measured bay and one allocated clip', plan, 'satisfied', 'satisfied', 1],
    [
      'ventilation envelope extends beyond the bay',
      {
        ...plan,
        locations: [
          { ...plan.locations[0], volume: { origin_mm: [0, 0, 0], size_mm: [200, 200, 130] } },
        ],
      },
      'blocked',
      'satisfied',
      1,
    ],
    [
      'required clip absent from the project fit',
      { ...plan, fitted_parts: [] },
      'satisfied',
      'unresolved',
      0,
    ],
  ].map(([label, proposed_installation, expectedClearance, expectedAllocation, expectedUsed]) => {
    const input = {
      architecture: {
        installation: {
          id: 'fictional.placement',
          name: 'Fictional placement',
          status: 'selected',
          schema_version: '1.0.0',
          component_instances: [{ id: owner, component_id: product.record.id, status: 'selected' }],
        },
        power_topology: {
          domains: [{ id: 'house', kind: 'dc', nominal_voltage_v: 24 }],
          bindings: [],
          edges: [],
          proposed_installation,
        },
      },
      requirements: {
        id: 'fictional.placement.requirements',
        house_domain_id: 'house',
        supplies: [],
        battery_banks: [],
        load_states: [],
      },
      assumptions: [
        {
          id: 'project.floor-layout',
          origin: 'project',
          statement:
            'Measured bay, mounting surface and independently selected installation hardware.',
        },
      ],
    };
    const catalog = [product.record];
    const replay = replayEngineeringPassport(evaluateInstalledSystem(input, catalog), catalog);
    if (!replay.ok) throw Error(replay.message);
    const { passport } = replay;
    const { findings, purchasing } = passport.practical_installation;
    const clearance = findings.find(
      (row) => row.id === '["thermal","panel","clearance:ventilation"]',
    );
    const allocation = findings.find((row) => row.id === '["procurement","panel","part:clip"]');
    const used = purchasing.kit.find(
      (item) => item.part.component_id === assumedClipCode,
    )?.used_quantity;
    if (
      clearance?.status !== expectedClearance ||
      allocation?.status !== expectedAllocation ||
      used !== expectedUsed
    )
      throw Error(
        `Fictional installation findings differ from independent project premises for ${label}.`,
      );
    return {
      label,
      expected: {
        clearance: expectedClearance,
        allocation: expectedAllocation,
        used: expectedUsed,
      },
      clearance,
      allocation,
      passport,
    };
  });
  return { product, cases };
}

async function fictionalSwitchingReceipt() {
  const product = await fictionalPublication({
    id: 'fixture.fitted-selector',
    host: 'fixture-channel-switching',
    manufacturer: 'Fictional Channel Equipment',
    model: 'Local Disconnect',
    code: 'LD-42',
    category: 'switch',
    productRole: 'disconnect',
    approvedFields: ['ports', 'conductive_relationships', 'switching'],
    rows: [
      ['DC bidirectional port line', '20 to 56 VDC'],
      ['DC bidirectional port load', '20 to 56 VDC'],
      ['Conductive contact link', 'Port line to port load'],
      ['Switch controlled contacts', 'link'],
      ['Switch position service', 'link'],
      ['Switch position isolated', 'none'],
    ],
  });
  const cases = [
    ['closed service position', product.record, 'service', 'satisfied'],
    ['isolated position', product.record, 'isolated', 'blocked'],
    ['position unavailable', product.record, undefined, 'unresolved'],
    ['unverified publication', product.unverified_record, 'service', 'unresolved'],
  ].map(([label, record, position, expected]) => {
    const input = {
      architecture: {
        installation: {
          id: 'fixture.switch-installation',
          name: 'Fitted disconnect circuit',
          status: 'selected',
          schema_version: '1.0.0',
          component_instances: [{ id: 'disconnect', component_id: record.id, status: 'selected' }],
        },
        power_topology: {
          domains: [{ id: 'house', kind: 'dc', nominal_voltage_v: 28 }],
          bindings: [
            { id: 'input-stud', instance_id: 'disconnect', port_id: 'line', domain_id: 'house' },
            { id: 'output-stud', instance_id: 'disconnect', port_id: 'load', domain_id: 'house' },
          ],
          edges: [
            { id: 'incoming', kind: 'wire', from: 'house', to: 'input-stud' },
            {
              id: 'fitted-contact',
              kind: 'conductive',
              from: 'input-stud',
              to: 'output-stud',
              instance_id: 'disconnect',
              relationship_id: 'link',
              ...(position === undefined ? {} : { switching_configuration_id: position }),
            },
          ],
        },
      },
      requirements: {
        id: 'fixture.switch.requirements',
        house_domain_id: 'house',
        supplies: [],
        battery_banks: [],
        load_states: [],
      },
      assumptions: [
        {
          id: 'project.switch-circuit',
          origin: 'project',
          statement:
            'Declare the installed direction, supply voltage, wiring and selected switch position.',
        },
      ],
    };
    const catalog = [record];
    const replay = replayEngineeringPassport(evaluateInstalledSystem(input, catalog), catalog);
    if (!replay.ok) throw Error(replay.message);
    const check = replay.passport.decisions.find((item) => item.id === 'edge:fitted-contact');
    if (check?.status !== expected)
      throw Error(
        `Fictional fitted DC continuity differs from the independent premise for ${label}.`,
      );
    return { label, expected, check, passport: replay.passport };
  });
  return { product, cases };
}

async function fictionalDependentSettingsReceipt() {
  const product = await fictionalPublication({
    id: 'fixture.harbor-settings',
    host: 'fixture-harbor-settings',
    manufacturer: 'Fictional Harbor Equipment',
    model: 'Harbor Charge Control',
    code: 'HC-16',
    category: 'other',
    approvedFields: [
      'installation_requirements',
      'dimensions_mm',
      'ports',
      'capabilities',
      'power_paths',
    ],
    rows: [
      ['Outer dimensions (h x w x d)', '100 x 80 x 30 mm'],
      ['DC input port supply', '20 to 30 VDC'],
      ['DC input port supply: maximum operating current', '12 A'],
      ['DC output port load', '11 to 15 VDC'],
      ['DC output port load: maximum operating current', '20 A'],
      ['DC conversion path regulated', 'From supply to load; isolated'],
      ['DC conversion path regulated: operating mode', 'Supply'],
      ['DC conversion path regulated: input DC voltage range', '20 to 30 VDC'],
      ['DC conversion path regulated: output DC voltage range', '11 to 15 VDC'],
      ['DC conversion path regulated: input current limit', '12 A'],
      ['DC conversion path regulated: input power limit', '240 W'],
      ['DC conversion path regulated: output current limit', '20 A'],
      ['DC conversion path regulated: output power limit', '200 W'],
      ['DC conversion path regulated: efficiency across the stated operating range', '90 %'],
      ['Mounting position upright', 'Body axes xyz; permitted surface: bulkhead'],
      ['Clearance for upright: all faces', 'None required'],
      ['Operating ambient temperature', '0 to 40 °C'],
      ['Storage ambient temperature', '-20 to 55 °C'],
      ['Allowed cooling airflow', 'forced-air'],
      ['Allowed enclosure types', 'ventilated'],
      ['Maximum heat rejection in operating', '30 W'],
      ['Maximum continuous output across ambient interval', '150 W from 0 to 30 °C'],
      ['Installation setting cooling-mode', 'Choices: normal,bypass'],
      ['Installation setting fan-control', 'Choices: auto,forced'],
      [
        'Installation setting cooling-mode: dependency fan',
        'Requires fan-control = forced; when selected = bypass',
      ],
      ['Installation setting charge-limit: range', '5 to 20 A'],
      ['Installation setting charge-limit: factory default', '10 A'],
    ],
  });
  const unit = 'controller';
  const owner = product.record.id;
  const settings = (fan) => [
    { instance_id: unit, component_id: owner, setting_id: 'cooling-mode', proposed: 'bypass' },
    { instance_id: unit, component_id: owner, setting_id: 'charge-limit', proposed: 14 },
    ...(fan === undefined
      ? []
      : [{ instance_id: unit, component_id: owner, setting_id: 'fan-control', proposed: fan }]),
  ];
  const cases = [
    ['declared bypass interlock satisfied', 'forced', 50, 'satisfied', 'satisfied'],
    ['ordinary fan mode conflicts with bypass', 'auto', 50, 'blocked', 'satisfied'],
    ['independent fan setting unavailable', undefined, 50, 'unresolved', 'satisfied'],
    ['independent cooling capacity understated', 'forced', 20, 'satisfied', 'blocked'],
    ['independent cooling capacity unknown', 'forced', undefined, 'satisfied', 'unresolved'],
  ].map(([label, fan, cooling, expected, expectedCooling]) => {
    const input = {
      architecture: {
        installation: {
          id: 'fictional.harbor-settings',
          name: 'Fictional Harbor configuration',
          status: 'selected',
          schema_version: '1.0.0',
          component_instances: [{ id: unit, component_id: owner, status: 'selected' }],
        },
        power_topology: {
          domains: [{ id: 'house', kind: 'dc', nominal_voltage_v: 24 }],
          bindings: [],
          edges: [],
          proposed_installation: {
            version: 'proposed-installation.v2',
            id: 'fictional.harbor-plan',
            assumption_id: 'project.harbor-settings',
            locations: [
              {
                id: 'cabinet',
                surface_kind: 'bulkhead',
                volume: { origin_mm: [0, 0, 0], size_mm: [200, 200, 200] },
                obstructions: [],
                thermal: {
                  ambient_c: { min: 20, max: 25 },
                  storage_ambient_c: { min: 4, max: 35 },
                  airflow: 'forced-air',
                  enclosure: 'ventilated',
                  ...(cooling === undefined
                    ? {}
                    : {
                        cooling_capacity: [
                          {
                            mode_id: 'operating',
                            maximum_w: cooling,
                            assumption_id: 'project.harbor-settings',
                          },
                        ],
                      }),
                },
              },
            ],
            placements: [
              {
                instance_id: unit,
                component_id: owner,
                location_id: 'cabinet',
                orientation_id: 'upright',
                origin_mm: [0, 0, 0],
              },
            ],
            fixed_placements: [],
            routes: [],
            terminations: [],
            settings: settings(fan),
            fitted_parts: [],
            purchasing: [],
            commissioning: [],
          },
        },
      },
      requirements: {
        id: 'fictional.harbor-settings.requirements',
        house_domain_id: 'house',
        supplies: [],
        battery_banks: [],
        load_states: [],
      },
      assumptions: [
        {
          id: 'project.harbor-settings',
          origin: 'project',
          statement:
            'The project selects bypass and a 14 amp charging limit. Fan configuration is stated independently.',
        },
      ],
    };
    const passport = evaluateInstalledSystem(input, [product.record]);
    const results = passport.practical_installation.settings;
    const bypass = results.find((entry) => entry.requirement.id === 'cooling-mode');
    const charge = results.find((entry) => entry.requirement.id === 'charge-limit');
    const coolingFinding = passport.practical_installation.findings.find(
      ({ id }) => id === '["thermal","cabinet","cooling:operating"]',
    );
    const output = passport.practical_installation.findings.find(
      ({ id }) => id === '["thermal","controller","output_derating"]',
    );
    if (
      bypass?.status !== expected ||
      charge?.status !== 'satisfied' ||
      coolingFinding?.status !== expectedCooling ||
      output?.status !== 'unresolved' ||
      charge.requirement.factory_default !== 10 ||
      charge.proposal.proposed !== 14
    )
      throw Error(
        `Fictional configuration does not match the dependent equipment setting for ${label}: ${JSON.stringify(results)}`,
      );
    return {
      label,
      expected,
      expectedCooling,
      bypass,
      charge,
      cooling: coolingFinding,
      output,
      passport,
    };
  });
  const outputCases = [
    ['below the published ambient limit', 120, 120, 'satisfied'],
    ['above the published ambient limit', 170, 170, 'blocked'],
    ['declared output disagrees with routed demand', 170, 120, 'unresolved'],
  ].map(([label, watts, declared, expected]) => {
    const input = JSON.parse(JSON.stringify(cases[0].passport.input));
    const topology = input.architecture.power_topology;
    const assumption = 'project.harbor-settings';
    topology.domains = [
      { id: 'external', kind: 'dc', nominal_voltage_v: 24 },
      { id: 'house', kind: 'dc', nominal_voltage_v: 12 },
    ];
    topology.bindings = [
      { id: 'input', instance_id: unit, port_id: 'supply', domain_id: 'external' },
      { id: 'output', instance_id: unit, port_id: 'load', domain_id: 'house' },
    ];
    topology.edges = [
      { id: 'feed', kind: 'wire', from: 'external', to: 'input' },
      {
        id: 'converter',
        kind: 'power_path',
        from: 'input',
        to: 'output',
        instance_id: unit,
        power_path_id: 'regulated',
      },
      { id: 'demand', kind: 'wire', from: 'output', to: 'bench-demand' },
    ];
    topology.directional_dc_conversion = [
      {
        edge_id: 'converter',
        mode: 'supply',
        enabled: true,
        source_separation: 'confirmed',
        assumption_id: assumption,
      },
    ];
    input.requirements.supplies = [
      {
        id: 'run',
        from: 'external',
        to: 'bench-demand',
        edge_ids: ['feed', 'converter', 'demand'],
        required_power_w: watts,
      },
    ];
    input.requirements.project_demands = [
      {
        id: 'bench-demand',
        domain_id: 'house',
        required_power_w: watts,
        provenance: {
          requirement_id: 'fixture.harbor-independent-load',
          pointer: '/loads/0',
          assumption_ids: [assumption],
        },
      },
    ];
    input.requirements.operating_point = {
      version: 'engineering-operating-point.v1',
      coincident_load_ids: ['bench-demand'],
      external_supplies: [
        {
          domain_id: 'external',
          voltage_v: 24,
          current_limit_a: 10,
          power_limit_w: 220,
          assumption_id: assumption,
        },
      ],
    };
    input.requirements.functional_engineering = {
      version: 'functional-engineering.v2',
      operating_point: 'electrical-operating-point.v1',
      uses: [
        {
          id: 'point',
          instance_id: unit,
          function_id: 'function.dc_converter',
          mode: 'dc_conversion',
          power_path_id: 'regulated',
          input_voltage_v: 24,
          output_voltage_v: 12,
          output_power_w: declared,
          conditions: [],
        },
      ],
    };
    const passport = evaluateInstalledSystem(input, [product.record]);
    const output = passport.practical_installation.findings.find(
      ({ id }) => id === '["thermal","controller","output_derating"]',
    );
    const dispatch = passport.decisions.find(({ id }) => id === 'operating-dispatch:converter');
    const conversion = passport.decisions.find(({ id }) => id === 'directional-dc:run:converter');
    if (
      output?.status !== expected ||
      dispatch?.status !== (watts === declared ? 'satisfied' : 'blocked') ||
      conversion?.status !== 'satisfied'
    )
      throw Error(
        `Fictional thermal output comparison differs for ${label}: ${JSON.stringify({ output, dispatch, conversion })}`,
      );
    return { label, expected, output, dispatch, conversion, passport };
  });
  const reverseSource = await fictionalPublication({
    id: 'fixture.sedge-supply',
    host: 'fixture-sedge-supply',
    manufacturer: 'Fictional Sedge Instrument Works',
    model: 'Sedge Bench Feed',
    code: 'SB-24',
    category: 'other',
    approvedFields: ['ports', 'capabilities'],
    rows: [
      ['DC output port feed', '22 to 26 VDC'],
      ['DC output port feed: maximum operating current', '12 A'],
      ['DC generation at port feed', 'Supplies DC power'],
      [
        'DC port feed: reverse current blocking',
        'Non-sinking in all operating states up to 25 VDC',
      ],
    ],
  });
  const reversible = await fictionalPublication({
    id: 'fixture.reversible-wren',
    host: 'fixture-reversible-wren',
    manufacturer: 'Fictional Wren Power Controls',
    model: 'Wren Two Bus Converter',
    code: 'WC-2',
    category: 'other',
    approvedFields: ['ports', 'capabilities', 'power_paths'],
    rows: [
      ['DC bidirectional port supply', '20 to 30 VDC'],
      ['DC bidirectional port load', '11 to 15 VDC'],
      ['DC bidirectional port supply: maximum operating current', '12 A'],
      ['DC bidirectional port load: maximum operating current', '20 A'],
      ...[
        ['charge', 'supply', 'load', '20 to 30 VDC', '11 to 15 VDC', '12 A', '20 A'],
        ['supply', 'load', 'supply', '11 to 15 VDC', '20 to 30 VDC', '20 A', '12 A'],
      ].flatMap(([mode, from, to, input, output, inputCurrent, outputCurrent]) => {
        const path = 'DC conversion path ' + mode;
        return [
          [path, `From ${from} to ${to}; isolated`],
          [path + ': operating mode', mode],
          [path + ': input DC voltage range', input],
          [path + ': output DC voltage range', output],
          [path + ': input current limit', inputCurrent],
          [path + ': output current limit', outputCurrent],
          [path + ': input power limit', '220 W'],
          [path + ': output power limit', '180 W'],
          [path + ': efficiency across the stated operating range', '90 %'],
        ];
      }),
    ],
  });
  const reverseCases = [
    [
      'exact source within the published non-sinking voltage',
      24,
      true,
      reverseSource.record,
      'satisfied',
    ],
    ['the fitted charging direction is disabled', 24, false, reverseSource.record, 'blocked'],
    [
      'the external source rail exceeds the published non-sinking voltage',
      25.5,
      true,
      reverseSource.record,
      'blocked',
    ],
    [
      'the exact source publication is pending verification',
      24,
      true,
      reverseSource.unverified_record,
      'unresolved',
    ],
  ].map(([label, sourceVoltage, enabled, supply, expected]) => {
    const input = JSON.parse(
      JSON.stringify(outputCases[0].passport.input, (_key, value) =>
        value === product.record.id ? reversible.record.id : value,
      ),
    );
    const topology = input.architecture.power_topology;
    const assumption = 'project.harbor-settings';
    topology.domains.find(({ id }) => id === 'external').nominal_voltage_v = sourceVoltage;
    topology.edges.find(({ id }) => id === 'converter').power_path_id = 'charge';
    topology.edges.push({
      id: 'converter.reverse',
      kind: 'power_path',
      from: 'output',
      to: 'input',
      instance_id: unit,
      power_path_id: 'supply',
    });
    const direction = {
      source_separation: 'confirmed',
      assumption_id: assumption,
      external_source_domain_id: 'external',
    };
    topology.directional_dc_conversion = [
      { ...direction, edge_id: 'converter', mode: 'charge', enabled },
      { ...direction, edge_id: 'converter.reverse', mode: 'supply', enabled: false },
    ];
    input.architecture.installation.component_instances.push({
      id: 'sedge',
      component_id: supply.id,
      status: 'selected',
    });
    topology.bindings.push({
      id: 'sedge.feed',
      instance_id: 'sedge',
      port_id: 'feed',
      domain_id: 'external',
    });
    topology.source_protection = {
      inventory: 'partial',
      assumption_id: assumption,
      external_source_bindings: [{ domain_id: 'external', binding_id: 'sedge.feed' }],
    };
    input.requirements.operating_point.external_supplies[0].voltage_v = sourceVoltage;
    delete input.requirements.functional_engineering;
    const passport = evaluateInstalledSystem(input, [reversible.record, supply]);
    const decision = passport.decisions.find(({ id }) => id === 'directional-dc:run:converter');
    if (decision?.status !== expected)
      throw Error(`Fictional reverse boundary ${label} ${JSON.stringify(decision)}`);
    return { label, expected, decision, passport };
  });
  return {
    product,
    cases,
    output_cases: outputCases,
    reverse_source: reverseSource,
    reversible_converter: reversible,
    reverse_source_cases: reverseCases,
    installation_safety: 'not_evaluated',
  };
}

async function fictionalFittedAcReceipt() {
  const publication = (code, model, role, ports, extra = []) => {
    const acService = (label, value) => ['Single-phase AC service: ' + label, value];
    const acPorts = ports.filter(([type]) => type.startsWith('AC'));
    const conductors = acPorts.flatMap(([, , port]) =>
      [
        ['l', 'Line'],
        ['n', 'Neutral'],
        ['pe', 'Protective earth'],
      ].flatMap(([id, conductor]) => [
        [`Connection point ${port}.${id} on port ${port}`, 'Field conductor terminal'],
        [`Terminal ${port}.${id}: conductor role`, conductor],
        ...(id === 'pe' ? [] : [[`Terminal ${port}.${id}: continuous AC current`, '30 A RMS']]),
      ]),
    );
    const switching = role === 'combined';
    const hasContacts = extra.some(([label]) => label.startsWith('Conductive contact '));
    const hasBreaker = extra.some(([label]) => label.startsWith('Circuit breaker '));
    const hasPaths = extra.some(([label]) =>
      /^AC (?:transfer|inversion|charging) path /.test(label),
    );
    return fictionalPublication({
      id: 'fixture.fitted-ac-' + code.toLowerCase(),
      host: 'fixture-fitted-ac-' + code.toLowerCase(),
      manufacturer: 'Fictional Aster Equipment',
      model,
      code,
      category: hasBreaker ? 'breaker' : 'other',
      approvedFields: [
        'ports',
        'connection_points',
        'physical_connection_model',
        'ac_equipment',
        ...(hasContacts ? ['conductive_relationships'] : []),
        ...(switching ? ['switching'] : []),
        ...(hasPaths ? ['capabilities', 'power_paths'] : []),
        ...(hasBreaker ? ['protection', 'circuit_protection'] : []),
      ],
      rows: [
        ...ports.map(([type, , port, voltage]) => [`${type} power port ${port}`, voltage]),
        ...acPorts.map(([, name, port]) => acService(name + ' port', port)),
        ...ports
          .filter(([type]) => type.startsWith('DC'))
          .map(([, name, port]) => acService(name + ' port', port)),
        ...conductors,
        acService('equipment role', role),
        acService('voltage range', '104 to 132 VAC'),
        acService('frequency range', '58 to 62 Hz'),
        acService('ambient temperature', '0 to 45 °C'),
        acService('waveform', 'Sinusoidal'),
        acService('continuous real power', '3000 W'),
        acService('continuous apparent power', '3000 VA'),
        acService('continuous RMS current', '25 A'),
        ...extra,
      ],
    });
  };
  const shore = await publication(
    'IN-41',
    'Cove AC Inlet',
    'shore',
    [['AC output', 'source', 'inlet', '104 to 132 VAC']],
    [
      ['Conductive contact return-bond', 'Connection point inlet.n to connection point inlet.pe'],
      ['AC connection service: bond relationship', 'return-bond'],
    ],
  );
  const outlet = await publication('OT-42', 'Cove Outlet', 'outlet', [
    ['AC input', 'input', 'load', '104 to 132 VAC'],
  ]);
  const combined = await publication(
    'CB-43',
    'Cove Storage Interface',
    'combined',
    [
      ['AC input', 'input', 'mains', '104 to 132 VAC'],
      ['AC output', 'output', 'out', '104 to 132 VAC'],
      ['DC bidirectional', 'dc', 'bank', '20 to 29 VDC'],
    ],
    [
      ['AC transfer path bypass', 'From mains to out'],
      ['AC inversion path inverse', 'From bank to out'],
      ['AC charging path charger', 'From mains to bank'],
      ['Conductive contact bypass-line', 'Connection point mains.l to connection point out.l'],
      ['Conductive contact bypass-neutral', 'Connection point mains.n to connection point out.n'],
      ['Conductive contact earth-link', 'Connection point mains.pe to connection point out.pe'],
      ['Switch controlled contacts', 'bypass-line, bypass-neutral'],
      ['Switch position shore-live', 'bypass-line, bypass-neutral'],
      ['Switch position island', 'none'],
      ['Switch position supply-lost', 'none'],
      ['Single-phase AC service: shore configuration', 'shore-live'],
      ['Single-phase AC service: inverter configuration', 'island'],
      ['Single-phase AC service: off configuration', 'supply-lost'],
      ['AC connection service: neutral switching', 'Switched'],
      ['AC connection service: reverse feed isolation', 'Positive isolation between sources'],
      ['AC transition fallback: prior source', 'Utility inlet'],
      ['AC transition fallback: next source', 'Battery inverter'],
      ['AC transition fallback: prior position', 'shore-live'],
      ['AC transition fallback: next position', 'island'],
      ['AC transition fallback: contact sequence', 'Opens before closing'],
      ['AC transition fallback: maximum interruption', '18 ms'],
      ['AC transition fallback: activation', 'Operator initiated'],
      ...[
        ['prior source', 'Utility inlet'],
        ['next source', 'Battery inverter'],
        ['prior position', 'shore-live'],
        ['next position', 'island'],
        ['contact sequence', 'Opens before closing'],
        ['maximum interruption', '18 ms'],
        ['activation', 'Automatic after selected feed fails'],
        ['all-open position', 'supply-lost'],
        ['inverter path', 'inverse'],
        ['inverter output during transfer', 'Physically open'],
        ['readiness', 'Battery and inverter ready'],
        ['restoration', 'Explicit selection'],
      ].map(([key, value]) => ['AC transition automatic: ' + key, value]),
      ['Pass-through: path', 'bypass'],
      ['Pass-through: continuous rating', '2400 W, 2400 VA, 20 A RMS'],
      [
        'AC pass-through: timed output',
        '3000 W, 3000 VA, 25 A RMS for 2 s; minimum repeat interval 60 s',
      ],
      ['Pass-through: input voltage', '104 to 132 VAC'],
      ['Pass-through: input frequency', '58 to 62 Hz'],
      ['Inverter: path', 'inverse'],
      ['Inverter: continuous rating', '1500 W, 1500 VA, 13 A RMS'],
      ['Inverter: battery voltage', '20 to 29 VDC'],
      ['Inverter: maximum battery current', '85 A'],
      ['Inverter: fixed efficiency', '90%'],
      ['Charger: path', 'charger'],
      ['Charger: continuous input rating', '720 W, 720 VA, 6 A RMS'],
      ['Charger: input voltage', '104 to 132 VAC'],
      ['Charger: input frequency', '58 to 62 Hz'],
      ['Charger: input power factor', '1'],
      ['Charger: battery voltage', '20 to 29 VDC'],
      ['Charger: maximum charge current', '24 A'],
      ['Charger: maximum charge power', '480 W'],
      ['Charger: fixed efficiency', '90%'],
      ['Charger: voltage regulation', 'Bulk at 27 VDC; reverse current blocked'],
      ['Charger: shared input response', 'Reduces charging when AC input is limited'],
      ['Shared AC input: continuous rating', '2400 W, 2400 VA, 20 A RMS'],
      ['Power assist: mode', 'synchronous'],
      ['Power assist: external sources', 'Shore'],
      ['Power assist: input voltage', '104 to 132 VAC'],
      ['Power assist: input frequency', '58 to 62 Hz'],
      ['Power assist: synchronization', 'Tracks the selected external source'],
      ['Power assist: export', 'Prevents reverse power flow'],
      ['Power assist: charger response', 'Reduces charging and restores it after assistance'],
      ['Power assist: external input rating', '1920 W, 1920 VA, 16 A RMS'],
      ['Power assist: inverter contribution', '1200 W, 1200 VA, 10 A RMS'],
      ['Power assist: combined output rating', '2880 W, 2880 VA, 24 A RMS'],
      [
        'Power assist: current injection',
        'In phase at the output terminals; inverter path inverse; charger path charger; bypass path bypass; output 104 to 132 VAC',
      ],
    ],
  );
  // Independent installation, measured conductor/contact values, settings and
  // loads. IDs name the specified terminals. Numeric premises do not read
  // back calculated values from the equipment envelope or the fitted solver.
  const measurements = {
    assumption_id: 'project.cove-received-test',
    operating_model: 'fitted-operating-model.v3',
    field_contacts: [{ material: 'copper', mating_family: 'field-lug', resistance_ohm: 0.001 }],
    ac_cables: [{ cable_id: 'project.measured-wire', real_resistance_ohm_per_m: 0.003 }],
    passive_contacts: [
      { component_id: combined.record.id, relationship_id: 'bypass-line', resistance_ohm: 0.001 },
      {
        component_id: combined.record.id,
        relationship_id: 'bypass-neutral',
        resistance_ohm: 0.001,
      },
    ],
  };
  const leg = {
    length_m: 1,
    material: 'copper',
    area_mm2: 4,
    insulation_type: 'xlpe',
    ac_impedance_ohm_per_m: 0.003,
    thermal: { ambient_c: 25, ampacity_a: 27 },
  };
  const leads = [
    ['l', 'ac_line'],
    ['n', 'ac_neutral'],
    ['pe', 'protective_earth'],
  ].flatMap(([key, conductor]) =>
    [
      ['incoming', 'ac.shore', 'inlet', 'ac.combined', 'mains'],
      ['outgoing', 'ac.combined', 'out', 'ac.outlet.demand', 'load'],
    ].map(([direction, fromInstance, fromPoint, toInstance, toPoint]) => {
      const terminal = (endpoint_id, port) => ({
        endpoint_id,
        point_id: port + '.' + key,
        conductor,
        mating_family: 'field-lug',
        mating_verified: true,
      });
      return {
        id: direction + '.' + key,
        conductor,
        from: terminal(fromInstance, fromPoint),
        to: terminal(toInstance, toPoint),
        leg,
        cable_id: 'project.measured-wire',
      };
    }),
  );
  const catalog = new Map([shore, combined, outlet].map(({ record }) => [record.id, record]));
  const equipment = [
    { instance_id: 'ac.shore', component_id: shore.record.id },
    { instance_id: 'ac.combined', component_id: combined.record.id },
    { instance_id: 'ac.outlet.demand', component_id: outlet.record.id },
  ];
  const cases = [
    ['light draw and charging', 300, true, leads, 'charging_or_passthrough', true],
    ['higher draw and zero charging', 1900, true, leads, 'supplementing', false],
    ['recovery with charging', 300, true, leads, 'charging_or_passthrough', true],
    [
      'neutral route evidence missing',
      1900,
      true,
      leads.filter(({ id }) => id !== 'incoming.n'),
      undefined,
      false,
    ],
  ].map(([label, watts, charge_enabled, routes, state, charging]) => {
    const requirements = {
      phases: 1,
      voltage_v: 120,
      frequency_hz: 60,
      waveform: 'sinusoidal',
      installation: { ambient_c: 25, maximum_drop_v: 4 },
      maximum_input_a: 12,
      maximum_charging_a: 18,
      conversion: { inverter: true, charger: true },
      power_assist: { assumption_id: 'project.cove-received-test', mode_id: 'synchronous' },
      sources: {
        shore: {
          voltage_v: { min: 120, max: 120 },
          frequency_hz: { min: 60, max: 60 },
          waveform: 'sinusoidal',
          real_w: 1800,
          apparent_va: 1800,
          rms_a: 15,
        },
      },
      loads: [
        {
          id: 'demand',
          running_w: watts,
          power_factor: 1,
          steady_power_model: 'constant_real_power',
          linear_current: 'sinusoidal_in_phase_with_voltage',
          operating_voltage_v: { min: 112, max: 126 },
          operating_frequency_hz: { min: 59, max: 61 },
          startup: { kind: 'steady_only' },
        },
      ],
    };
    const system = {
      version: 'installed-ac-system.v5',
      arrangement: 'combined',
      equipment,
      leads: routes,
      requirements,
    };
    const point = {
      source: 'shore',
      available_sources: ['shore'],
      active_load_ids: ['demand'],
      charge_enabled,
    };
    const profile = qualifiedAcProfile(combined.record);
    const plan = planAcPoint(requirements, point, 24, profile, profile, true);
    if (!plan) throw Error('Fictional AC project cannot resolve the nominal point.');
    const result = planWithFittedAcLoss(
      system,
      point,
      catalog,
      measurements,
      plan,
      undefined,
      undefined,
      true,
      24,
    );
    if (
      result.power_assist?.state !== state ||
      (state === undefined
        ? result.fitted_ac?.status !== 'unresolved'
        : result.fitted_ac?.status !== 'satisfied') ||
      (state !== undefined && result.available_charger_input_w > 0 !== charging)
    )
      throw Error(
        `Fictional AC fit differs for ${label}: ${JSON.stringify({ fitted: result.fitted_ac?.status, checks: result.checks, reason: result.fitted_ac?.reason, assist: result.power_assist?.state })}`,
      );
    return { label, expected: { state: state ?? null, charging }, system, point, result };
  });
  const breaker = await publication(
    'PB-44',
    'Cove Feeder Interrupter',
    'protection',
    [
      ['AC input', 'input', 'supply', '104 to 132 VAC'],
      ['AC output', 'output', 'load', '104 to 132 VAC'],
    ],
    [
      ['Conductive contact live', 'Connection point supply.l to connection point load.l'],
      ['Conductive contact return', 'Connection point supply.n to connection point load.n'],
      ['Conductive contact earth', 'Connection point supply.pe to connection point load.pe'],
      ['Circuit breaker feed: protected relationship', 'live'],
      ...[
        ['standard', 'Fictional Cove interruption protocol CX-32'],
        ['application use', 'Primary'],
        ['operating ambient', '0 to 45 °C'],
        ['working voltage', '132 VAC'],
        ['continuous current', '25 A'],
        ['feed direction', 'Line to load'],
        ['line port', 'supply'],
        ['series poles', '1'],
        ['phases', '1'],
        ['frequency', '58 to 62 Hz'],
        ['interruption prospective current', '100 to 2000 A'],
        ['interruption voltage', '104 to 132 VAC'],
        ['interruption power factor', '0.4 to 1 PF'],
        ['interruption test basis', 'Published RMS power-factor test'],
      ].map(([key, value]) => ['AC breaker application cx: ' + key, value]),
    ],
  );
  const charger = await publication(
    'CH-45',
    'Cove Shore Charger',
    'charger',
    [
      ['AC input', 'input', 'supply', '104 to 132 VAC'],
      ['DC output', 'dc', 'battery', '20 to 30 VDC'],
    ],
    [
      ['AC charging path charge', 'From supply to battery'],
      ['Charger: path', 'charge'],
      ['Charger: continuous input rating', '480 W, 480 VA, 4 A RMS'],
      ['Charger: input voltage', '104 to 132 VAC'],
      ['Charger: input frequency', '58 to 62 Hz'],
      ['Charger: input power factor', '1'],
      ['Charger: battery voltage', '20 to 30 VDC'],
      ['Charger: maximum charge current', '12 A'],
      ['Charger: maximum charge power', '300 W'],
      ['Charger: fixed efficiency', '90%'],
      ['Charger: voltage regulation', 'Bulk at 27 VDC; reverse current blocked'],
    ],
  );
  const requirements = {
    phases: 1,
    voltage_v: 120,
    frequency_hz: 60,
    waveform: 'sinusoidal',
    autonomous_required: false,
    maximum_input_a: 12,
    maximum_charging_a: 10,
    conversion: { inverter: false, charger: true },
    sources: {
      shore: {
        assumption_id: 'project.cove-grounding',
        voltage_v: { min: 118, max: 122 },
        frequency_hz: { min: 59, max: 61 },
        waveform: 'sinusoidal',
        real_w: 1500,
        apparent_va: 1500,
        rms_a: 12,
        bonding: 'bonded',
      },
    },
    loads: [],
    installation: {
      assumption_id: 'project.cove-grounding',
      ambient_c: 25,
      source_lead_m: 1,
      equipment_lead_m: 1,
      feeder_m: 1,
      source_to_protector_m: 1,
      maximum_drop_v: 4,
      bonding: 'one_active_bond',
      branch_residual_protection: 'unresolved',
      external_grounding: 'within_declared_source_basis',
    },
  };
  const groundingPoint = {
    source: 'shore',
    available_sources: ['shore'],
    active_load_ids: [],
    charge_enabled: false,
  };
  const groundingPlan = planAcPoint(
    requirements,
    groundingPoint,
    24,
    undefined,
    qualifiedAcProfile(charger.record),
    true,
  );
  if (!groundingPlan) throw Error('Fictional charger project lacks its nominal operating point.');
  const groundingEquipment = [
    { instance_id: 'ac.shore', component_id: shore.record.id },
    { instance_id: 'ac.shore-protection', component_id: breaker.record.id },
    { instance_id: 'ac.charger', component_id: charger.record.id },
  ];
  const groundingLeads = [
    ['l', 'ac_line'],
    ['n', 'ac_neutral'],
    ['pe', 'protective_earth'],
  ].flatMap(([letter, conductor]) =>
    [
      ['ac.shore.exposure', 'ac.shore', 'inlet', 'ac.shore-protection', 'supply'],
      ['ac.charger.input', 'ac.shore-protection', 'load', 'ac.charger', 'supply'],
    ].map(([segment, from, fromPort, to, toPort]) => {
      const terminal = (endpoint_id, port) => ({
        endpoint_id,
        point_id: port + '.' + letter,
        conductor,
        mating_family: 'field-lug',
        mating_verified: true,
      });
      return {
        id: segment + '.' + conductor,
        conductor,
        from: terminal(from, fromPort),
        to: terminal(to, toPort),
        cable_id: 'project.measured-wire',
        leg: {
          ...leg,
          insulation_voltage_v: 300,
          thermal: {
            ...leg.thermal,
            assumption_id: 'project.cove-grounding',
            routing: 'open',
            bundle_size: 1,
            terminal_temperature_basis_c: 75,
            maximum_clearing_s: 0.03,
            withstand_a2s: 250,
          },
        },
      };
    }),
  );
  const groundingCases = [
    [
      'one bonded shore source and separate PE',
      groundingLeads,
      ['satisfied', 'satisfied', 'satisfied'],
    ],
    [
      'charger PE lead ends on a line terminal',
      groundingLeads.map((lead) =>
        lead.id === 'ac.charger.input.protective_earth'
          ? { ...lead, to: { ...lead.to, point_id: 'supply.l' } }
          : lead,
      ),
      ['blocked', 'blocked', 'satisfied'],
    ],
  ].map(([label, routes, expected]) => {
    const input = {
      architecture: {
        installation: {
          id: 'fictional.cove-grounding',
          name: 'Fictional Cove charger grounding',
          status: 'selected',
          schema_version: '1.0.0',
          component_instances: groundingEquipment.map(({ instance_id, component_id }) => ({
            id: instance_id,
            component_id,
            status: 'selected',
          })),
        },
        power_topology: {
          domains: [{ id: 'house', kind: 'dc', nominal_voltage_v: 24 }],
          bindings: [],
          edges: [],
          ac_system: {
            version: 'installed-ac-system.v3',
            arrangement: 'separate',
            equipment: groundingEquipment,
            leads: routes,
            requirements,
            points: [groundingPoint],
            point: groundingPoint,
            flow: acOperatingFlow(groundingPlan, undefined, 0, 1),
            hours: 1,
          },
        },
      },
      requirements: {
        id: 'fictional.cove-grounding.requirements',
        house_domain_id: 'house',
        supplies: [],
        battery_banks: [],
        load_states: [],
      },
      assumptions: [
        {
          id: 'project.cove-grounding',
          origin: 'project',
          statement:
            'Inspected shore grounding and separate conductor routes. The supply has one neutral-to-PE bond.',
        },
      ],
    };
    const catalog = [shore.record, breaker.record, charger.record];
    const passport = evaluateInstalledSystem(input, catalog);
    const decisions = [
      'installed-ac:earth',
      'installed-ac:bond',
      'installed-ac:contact.ac.shore-protection.return',
    ].map((id) => passport.decisions.find((decision) => decision.id === id));
    if (decisions.some((decision, index) => decision?.status !== expected[index]))
      throw Error(`Fictional grounding proof differs for ${label}: ${JSON.stringify(decisions)}`);
    return { label, expected, decisions, passport };
  });
  return {
    installation_safety: 'not_evaluated',
    products: [shore, combined, outlet],
    measurements,
    cases,
    grounding: { products: [shore, breaker, charger], cases: groundingCases },
  };
}

async function fictionalScheduledAcReceipt({ products, grounding, measurements }) {
  const [shore, combined, outlet] = products;
  const breaker = grounding.products[1];
  const panel = await fictionalPublication({
    id: 'fixture.transition-panel',
    host: 'fixture-transition-panel',
    manufacturer: 'Fictional Aster Equipment',
    model: 'Cove Branch Panel',
    code: 'BP-46',
    category: 'other',
    approvedFields: [
      'ports',
      'ac_equipment',
      'connection_points',
      'physical_connection_model',
      'conductive_relationships',
    ],
    rows: [
      ['AC input power port feed', '104 to 132 VAC'],
      ['AC output power port tap', '104 to 132 VAC'],
      ...[
        ['equipment role', 'panel'],
        ['input port', 'feed'],
        ['branch.1 port', 'tap'],
        ['voltage range', '104 to 132 VAC'],
        ['frequency range', '58 to 62 Hz'],
        ['ambient temperature', '0 to 45 °C'],
        ['waveform', 'Sinusoidal'],
        ['continuous real power', '3000 W'],
        ['continuous apparent power', '3000 VA'],
        ['continuous RMS current', '25 A'],
      ].map(([key, val]) => ['Single-phase AC service: ' + key, val]),
      ...['feed', 'tap'].flatMap((port) =>
        [
          ['l', 'Line'],
          ['n', 'Neutral'],
          ['pe', 'Protective earth'],
        ].flatMap(([id, role]) => [
          ['Connection point ' + port + '.' + id + ' on port ' + port, 'Field conductor terminal'],
          ['Terminal ' + port + '.' + id + ': conductor role', role],
          ...(id === 'pe'
            ? []
            : [['Terminal ' + port + '.' + id + ': continuous AC current', '30 A RMS']]),
        ]),
      ),
      ...['l', 'n', 'pe'].map((id) => [
        'Conductive contact through.' + id,
        'Connection point feed.' + id + ' to connection point tap.' + id,
      ]),
      ['AC contact through.l: operating limits', '104 to 132 VAC; 58 to 62 Hz; 4 A RMS'],
      ['AC contact through.l: timed service', '7 A RMS for 1.5 s; minimum repeat interval 20 s'],
    ],
  });
  const base = grounding.cases[0].passport.input;
  const groundSystem = base.architecture.power_topology.ac_system;
  const assumption = groundSystem.requirements.installation.assumption_id;
  const transitionAssumption = 'project.cove-transfer-tolerance';
  const byKind = {
    shore: shore.record,
    combined: combined.record,
    panel: panel.record,
    protection: breaker.record,
    outlet: outlet.record,
  };
  const range = (min, max = min) => ({ min, max });
  const cases = [];
  for (const [tolerance, transitionAuthorized, expected, automatic = false] of [
    [30, true, 'satisfied'],
    [10, true, 'blocked'],
    [30, false, 'unresolved'],
    [30, true, 'satisfied', true],
    [19, true, 'blocked', true],
    [30, false, 'unresolved', true],
  ]) {
    // The installation independently allows a 20 ms open interval. The
    // publication's 18 ms limit and each load's tolerance are compared to it.
    const excursion = {
      transition_id: 'island',
      interruption_ms: 20,
      triggered_h: 1,
      prior_available_sources: ['shore'],
    };
    const requirements = {
      ...groundSystem.requirements,
      conversion: { inverter: true, charger: true },
      loads: [
        {
          id: 'demand',
          running_w: 300,
          power_factor: 1,
          steady_power_model: 'constant_real_power',
          linear_current: 'sinusoidal_in_phase_with_voltage',
          lead_length_m: 1,
          operating_voltage_v: range(112, 126),
          operating_frequency_hz: range(59, 61),
          startup: { kind: 'steady_only' },
          maximum_interruption_ms: tolerance,
        },
      ],
      transitions: [
        {
          id: 'island',
          assumption_id: transitionAssumption,
          from: 'shore',
          to: 'inverter',
          activation: automatic ? 'automatic_on_source_loss' : 'scheduled',
          load_ids: ['demand'],
          required: true,
          ...(automatic
            ? {
                automatic_operation: {
                  maximum_interruption_ms: excursion.interruption_ms,
                  readiness: 'battery_and_inverter_ready',
                  restoration: 'explicit_selection',
                },
              }
            : {}),
        },
      ],
    };
    const selection = acInstallationInventory(requirements, 'combined');
    const roleRecords = new Map(selection.roles.map(({ id, kind }) => [id, byKind[kind]]));
    const inventory = Array.from(roleRecords, ([instance_id, record]) => ({
      instance_id,
      component_id: record.id,
    }));
    const lead = groundSystem.leads[0];
    const newLeg = { ...lead.leg };
    const terminal = (endpoint, letter, conductor) => ({
      endpoint_id: endpoint.instance,
      point_id: roleRecords.get(endpoint.instance).ac_equipment.ports[endpoint.port] + '.' + letter,
      conductor,
      mating_family: 'field-lug',
      mating_verified: true,
    });
    const leads = selection.segments.flatMap(({ id, from, to, length }) =>
      [
        ['l', 'ac_line'],
        ['n', 'ac_neutral'],
        ['pe', 'protective_earth'],
      ].map(([letter, conductor]) => ({
        id: id + '.' + conductor,
        conductor,
        from: terminal(from, letter, conductor),
        to: terminal(to, letter, conductor),
        leg: { ...newLeg, length_m: length },
        cable_id: lead.cable_id,
      })),
    );
    const points = [
      {
        source: 'shore',
        available_sources: ['shore'],
        active_load_ids: ['demand'],
        charge_enabled: false,
      },
      {
        source: 'inverter',
        available_sources: [],
        active_load_ids: ['demand'],
        charge_enabled: false,
        ...(automatic ? { automatic_fallback: { ...excursion, phase: 'inverter' } } : {}),
      },
    ];
    if (automatic) {
      points.push({
        source: 'off',
        available_sources: [],
        active_load_ids: [],
        charge_enabled: false,
        automatic_fallback: { ...excursion, phase: 'interruption' },
      });
    }
    const point = automatic ? points[2] : points[0];
    const hours = automatic ? excursion.interruption_ms / 3_600_000 : 1;
    const basis = {
      ...measurements,
      assumption_id: assumption,
      passive_contacts: [
        ...measurements.passive_contacts,
        ...['live', 'return'].map((relationship_id) => ({
          component_id: breaker.record.id,
          relationship_id,
          resistance_ohm: 0.001,
        })),
        ...['through.l', 'through.n'].map((relationship_id) => ({
          component_id: panel.record.id,
          relationship_id,
          resistance_ohm: 0.001,
        })),
      ],
    };
    const automatic_faults = {
      basis: {
        version: 'automatic-ac-fault-basis.v2',
        assumption_id: assumption,
        ambient_c: range(20, 30),
        conductor_temperature_c: range(30, 55),
        frequency_hz: range(59, 61),
        maximum_clearing_s: 0.03,
        cases: [
          {
            id: 'bolted-neutral',
            fault_class: 'l1_neutral',
            fault: { kind: 'bolted' },
            qualification: 'automatic_required',
          },
        ],
        sources: [
          {
            assumption_id: assumption,
            source_instance_id: 'ac.shore',
            component_id: shore.record.id,
            port_id: 'inlet',
            mode: 'shore',
            fault_class: 'l1_neutral',
            voltage_v: range(118, 122),
            frequency_hz: range(59, 61),
            available_s: 0.1,
            response: {
              kind: 'series_voltage_source',
              internal: { resistance_ohm: range(0.1, 0.15), reactance_ohm: range(0.08, 0.12) },
            },
          },
        ],
        cables: [
          {
            cable_id: lead.cable_id,
            area_mm2: 4,
            material: 'copper',
            resistance_ohm_per_m: range(0.003, 0.004),
            reactance_ohm_per_m: range(0.001),
          },
        ],
        field_contacts: [
          {
            mating_family: 'field-lug',
            material: 'copper',
            impedance: { resistance_ohm: range(0.001), reactance_ohm: range(0.0001) },
          },
        ],
        passive_paths: [],
      },
    };
    const catalog = [
      ...new Map([...roleRecords.values()].map((record) => [record.id, record])).values(),
    ];
    const plan = planAcPoint(
      requirements,
      point,
      24,
      qualifiedAcProfile(combined.record),
      qualifiedAcProfile(combined.record),
      true,
    );
    const system = {
      version: automatic ? 'installed-ac-system.v9' : 'installed-ac-system.v8',
      arrangement: 'combined',
      requirements,
      equipment: inventory,
      leads,
      points,
      point,
      hours,
      flow: {
        ...acOperatingFlow(plan, undefined, 0, hours),
        ...(automatic
          ? {
              automatic_interruption: {
                requested_wh: 300 * hours,
                interrupted_h: hours,
                triggered_h: excursion.triggered_h,
              },
            }
          : {}),
      },
      fitted_operating: { version: 'fitted-ac-operating.v4', basis },
      automatic_faults,
    };
    const input = {
      ...base,
      assumptions: [
        ...base.assumptions,
        ...(transitionAuthorized
          ? [
              {
                id: transitionAssumption,
                origin: 'project',
                statement:
                  'The fictional load has the independently specified interruption tolerance. Both service modes are fitted.',
              },
            ]
          : []),
      ],
      architecture: {
        ...base.architecture,
        installation: {
          ...base.architecture.installation,
          component_instances: inventory.map(({ instance_id, component_id }) => ({
            id: instance_id,
            component_id,
            status: 'selected',
          })),
        },
        power_topology: { ...base.architecture.power_topology, ac_system: system },
      },
    };
    const proof = evaluateInstalledSystem(input, catalog);
    const verdict = proof.decisions.find(({ id }) => id === 'installed-ac:transition.island');
    const neutral = proof.decisions.find(
      ({ id }) => id === 'installed-ac:contact.ac.combined.bypass-neutral',
    );
    const switching = proof.decisions.find(({ id }) => id === 'installed-ac:switch.ac.combined');
    if (
      verdict?.status !== expected ||
      (!automatic && (neutral?.status !== 'satisfied' || switching?.status !== 'satisfied')) ||
      (automatic &&
        (!verdict?.inputs.trigger_established ||
          verdict.inputs.missed?.requested_wh !== 300 * hours ||
          verdict.inputs.applications.length !== 1 ||
          verdict.inputs.applications[0].maximum_interruption_ms !== 18))
    )
      throw Error(
        'Fictional fitted transfer, neutral or static isolation differed: ' +
          JSON.stringify({ tolerance, verdict, neutral, switching }),
      );
    cases.push({
      activation: automatic ? 'automatic_on_source_loss' : 'scheduled',
      tolerance,
      transition_authorized: transitionAuthorized,
      expected,
      verdict,
      neutral,
      switching,
      passport: proof,
    });
  }
  const publishedContact = qualifiedAcProfile(panel.record)?.contact_operating_ranges?.[
    'through.l'
  ];
  if (
    publishedContact?.continuous_a !== 4 ||
    publishedContact.service_transient?.maximum_a !== 7 ||
    publishedContact.service_transient.maximum_s !== 1.5
  )
    throw Error(
      'Fictional branch contact did not retain the published continuous and timed duties.',
    );
  const timedPassThrough = [
    { interval: 90, seconds: 1 },
    { interval: 30, seconds: 1 },
    { interval: 90, seconds: 1.75 },
  ].map(({ interval, seconds }) => {
    const baseline = cases[0].passport;
    const input = globalThis.structuredClone(baseline.input);
    const system = input.architecture.power_topology.ac_system;
    const catalog = new Map(baseline.component_bindings.map(({ record }) => [record.id, record]));
    const profile = qualifiedAcProfile(combined.record);
    const point = {
      source: 'shore',
      available_sources: ['shore'],
      active_load_ids: ['demand'],
      charge_enabled: false,
      startup_load_id: 'demand',
    };
    const start = 0.1;
    const previous = start - interval / 3600;
    system.requirements.sources.shore.timed = {
      real_w: 900,
      apparent_va: 900,
      rms_a: 8,
      duration_s: 2,
      minimum_repeat_interval_s: 20,
    };
    system.requirements.loads[0].startup = {
      kind: 'event',
      real_w: 600,
      apparent_va: 600,
      duration_s: seconds,
      minimum_repeat_interval_s: 90,
    };
    delete system.requirements.transitions;
    system.point = point;
    system.points = [point];
    system.hours = seconds / 3600;
    const event = {
      load_id: 'demand',
      start_h: start,
      duration_s: seconds,
      status: 'satisfied',
      profile_hours: 1,
      repeat_profile: false,
      minimum_start_interval_s: (start - previous) * 3600,
    };
    system.fitted_operating.scheduled_event = event;
    system.fitted_operating.basis.scheduled_ac_events = [
      { load_id: 'demand', at_h: previous },
      { load_id: 'demand', at_h: start },
    ];
    const nominal = planAcPoint(system.requirements, point, 24, profile, profile, true);
    const fitted = planWithFittedAcLoss(
      system,
      point,
      catalog,
      system.fitted_operating.basis,
      nominal,
      event,
      0,
      true,
      24,
    );
    system.flow = acOperatingFlow(fitted, undefined, 0, system.hours);
    const passport = evaluateInstalledSystem(input, [...catalog.values()]);
    const decide = (id) =>
      passport.decisions.find((item) => item.id === 'installed-ac:operating.' + id);
    const duty = decide('fitted_passthrough_duty');
    const recovery = decide('fitted_transfer_recovery');
    const law = passport.decisions.find(({ id }) => id === 'installed-ac:fitted-energy');
    const expected = interval === 90 ? 'satisfied' : 'blocked';
    const contactApplies = seconds < 1.5;
    const contact = fitted.fitted_ac.sections?.find(({ id }) => id === 'ac.panel/through.l');
    if (
      !contact ||
      contact.rms_current_upper_a <= publishedContact.continuous_a ||
      contact.rms_current_upper_a > publishedContact.service_transient.maximum_a ||
      contact.status !== (contactApplies ? 'satisfied' : 'blocked')
    )
      throw Error('Fictional contact did not independently bind the fitted branch duty.');
    if (
      contactApplies
        ? duty?.status !== 'satisfied' ||
          recovery?.status !== expected ||
          law?.status !== 'satisfied' ||
          system.flow.delivered_w !== 600
        : fitted.fitted_ac.status !== 'blocked' || law?.status !== 'blocked'
    )
      throw Error(
        'Fictional fitted single-phase timed pass-through differed: ' +
          JSON.stringify({
            interval,
            seconds,
            duty: duty?.status,
            recovery: recovery?.status,
            fitted: law?.status,
            flow: system.flow,
            proof: { status: fitted.fitted_ac.status, reason: fitted.fitted_ac.reason },
          }),
      );
    return {
      interval,
      seconds,
      publishedContact,
      contact,
      fitting: fitted.fitted_ac,
      duty,
      recovery,
      fitted: law,
      passport,
    };
  });
  return {
    panel,
    cases,
    timed_pass_through: timedPassThrough,
    installation_safety: 'not_evaluated',
  };
}

async function fictionalProtectionCurveReceipt() {
  const publication = (code, model, early, clear) =>
    fictionalPublication({
      id: 'fixture.protection-curve-' + code.toLowerCase(),
      host: 'fixture-protection-' + code.toLowerCase(),
      manufacturer: 'Fictional Tamarack Protection',
      model,
      code,
      category: 'fuse',
      approvedFields: ['ports', 'conductive_relationships', 'protection', 'circuit_protection'],
      rows: [
        ['DC bidirectional power port line', '12 to 60 VDC'],
        ['DC bidirectional power port load', '12 to 60 VDC'],
        ['Conductive contact link', 'Port line to port load'],
        ['DC fuse cartridge: Protected contacts', 'link'],
        ['DC fuse: Form factor', 'Fixture-S1'],
        ['DC fuse: Standard', 'Fictional manufacturer test specification TP-20'],
        ['DC fuse: Application use', 'Primary'],
        ['DC fuse: Operating ambient', '-10 to 55 °C'],
        ['DC fuse: Working voltage', '60 VDC'],
        ['DC fuse: Continuous current', '20 A'],
        ['DC fuse: Interrupting prospective current', '40 to 500 A'],
        ['DC fuse: Interrupting voltage', '12 to 60 VDC'],
        ['DC fuse: Interrupting DC time constant', '1 to 4 ms'],
        ['DC fuse time-current curve: Prospective current', '100 to 300 A'],
        ['DC fuse curve: Applied voltage', '24 to 48 VDC'],
        ['DC fuse curve: DC time constant', '1 to 3 ms'],
        ['DC fuse curve: Thermal state', 'Throughout application'],
        ['DC fuse curve: Interpolation', 'Linear'],
        ['Earliest operation at 100 A', early[0]],
        ['Earliest operation at 300 A', early[1]],
        ['Latest total clearing at 100 A', clear[0]],
        ['Latest total clearing at 300 A', clear[1]],
      ],
    });
  const upstream = await publication(
    'UP-55',
    'Tamarack Time-Delay',
    ['0.8 s', '0.4 s'],
    ['1.0 s', '0.6 s'],
  );
  const downstream = await publication(
    'DN-56',
    'Tamarack Rapid',
    ['0.3 s', '0.1 s'],
    ['0.5 s', '0.2 s'],
  );
  const exposure = {
    prospective_a: { min: 150, max: 275 },
    working_voltage_v: { min: 28, max: 30 },
    dc_time_constant_ms: 2,
  };
  const cases = [
    ['separate clearing and operation curves', exposure, downstream.record, 'full'],
    [
      'exposure extends beyond published dynamics',
      { ...exposure, dc_time_constant_ms: 3.5 },
      downstream.record,
      'unresolved',
    ],
    ['independent verification unavailable', exposure, downstream.unverified_record, 'unresolved'],
  ].map(([label, fault, device, expected]) => {
    const curve = (record) => {
      const app = record.circuit_protection.applications[0];
      return hasCurrentCanonicalVerification(record) &&
        dcFaultQualification(app.interruption, fault) === 'satisfied' &&
        dcFaultQualification(app.time_current.conditions, fault) === 'satisfied'
        ? app.time_current
        : undefined;
    };
    // The known gap is retained in the ledger. This is a scoped curve
    // comparison, without an installed selectivity or fault clearance claim.
    const result = compareTimeCurrentSelectivity(
      fault.prospective_a,
      curve(device)?.latest_total_clearing,
      curve(upstream.record)?.earliest_operation,
    );
    if (result.status !== expected) throw Error(`Fictional curve comparison differs for ${label}.`);
    return { label, fault, expected, result };
  });
  return { upstream, downstream, cases, installation_safety: 'not_evaluated' };
}

async function fictionalSplitAcSourceReceipt(transfer) {
  const product = await fictionalPublication({
    id: 'fixture.meadow-split-inlet',
    host: 'fixture-meadow-split-inlet',
    manufacturer: 'Fictional Meadow Equipment',
    model: 'Meadow Four-Wire Inlet',
    code: 'MI-42',
    category: 'other',
    approvedFields: [
      'ports',
      'connection_points',
      'ac_equipment',
      'physical_connection_model',
      'conductive_relationships',
    ],
    rows: [
      ['AC output power port inlet', '110 to 130 VAC'],
      ...['live-a', 'live-b', 'return', 'earth'].map((id) => [
        `Connection point ${id} on port inlet`,
        'Field conductor terminal',
      ]),
      ['Terminal live-a: conductor role', 'Line'],
      ['Terminal live-b: conductor role', 'Line'],
      ['Terminal return: conductor role', 'Neutral'],
      ['Terminal earth: conductor role', 'Protective earth'],
      ['Terminal live-a: continuous AC current', '30 A RMS'],
      ['Terminal live-b: continuous AC current', '28 A RMS'],
      ['Terminal return: continuous AC current', '24 A RMS'],
      ...['live-a', 'live-b', 'return', 'earth'].flatMap((key) => [
        [`Terminal ${key}: terminal mating family`, 'field-lug'],
        [`Terminal ${key}: working AC voltage`, '300 VAC'],
        [`Terminal ${key}: AC fault energy withstand`, '300 A²s'],
      ]),
      ['Conductive contact source-bond', 'Connection point return to connection point earth'],
      ['AC connection service: bond relationship', 'source-bond'],
      ...[
        ['equipment role', 'shore'],
        ['source port', 'inlet'],
        ['voltage range', '110 to 130 VAC'],
        ['frequency range', '58 to 62 Hz'],
        ['ambient temperature', '0 to 45 °C'],
        ['waveform', 'Sinusoidal'],
        ['continuous real power', '7200 W'],
        ['continuous apparent power', '7200 VA'],
        ['continuous RMS current', '30 A'],
      ].map(([key, value]) => ['Single-phase AC service: ' + key, value]),
      ...[
        ['line 1', 'live-a'],
        ['line 2', 'live-b'],
        ['neutral', 'return'],
        ['protective earth', 'earth'],
      ].map(([role, point]) => ['Split AC port inlet: ' + role + ' terminal', point]),
      ['Split AC supply: connection', 'Split phase'],
      ['Split AC supply: phase relationship', '180 degrees'],
      ['Split AC supply: line-to-line voltage', '220 to 260 VAC'],
      ['Split AC supply: line 1 current', '30 A RMS'],
      ['Split AC supply: line 2 current', '28 A RMS'],
      ['Split AC supply: neutral current', '24 A RMS'],
      ['Split AC port inlet pair line to line: voltage', '220 to 260 VAC'],
      ['Split AC port inlet pair line to line: frequency', '58 to 62 Hz'],
    ],
  });
  const profile = qualifiedAcProfile(product.record);
  const terminals = ['live-a', 'live-b', 'return', 'earth'].map((id) => [
    id,
    acPointConductor(product.record, id),
  ]);
  const expected = [
    ['live-a', 'ac_line'],
    ['live-b', 'ac_line_2'],
    ['return', 'ac_neutral'],
    ['earth', 'protective_earth'],
  ];
  if (
    artifactDigest(terminals) !== artifactDigest(expected) ||
    profile?.split_phase?.supply?.phase_angle_degrees !== 180 ||
    profile.split_phase.supply.l2_a !== 28 ||
    profile.split_phase.port_operating_applications.inlet?.[0]?.connection !== 'l1_l2'
  )
    throw Error(
      'Fictional split-phase publication did not reach its exact verified terminal and pair consumer.',
    );
  const fitted = await fittedSplitPhaseReceipt(product, transfer);
  return { product, terminals, expected, fitted, installation_safety: 'not_evaluated' };
}

async function fittedSplitPhaseReceipt(source, transfer) {
  const wiring = [
    ['l1', 'Line', 'line 1'],
    ['l2', 'Line', 'line 2'],
    ['n', 'Neutral', 'neutral'],
    ['pe', 'Protective earth', 'protective earth'],
  ];
  const publication = (equipmentRole, code, ports, extra = [], paired = true) =>
    fictionalPublication({
      id: 'fixture.meadow-split-' + code.toLowerCase(),
      host: 'fixture-meadow-split-' + code.toLowerCase(),
      manufacturer: 'Fictional Meadow Equipment',
      model: 'Meadow ' + equipmentRole + ' ' + code,
      code,
      category: 'other',
      productRole: equipmentRole === 'protection' ? 'breaker' : 'other',
      approvedFields: [
        'ports',
        'ac_equipment',
        'connection_points',
        'physical_connection_model',
        ...(ports.length === 2 ? ['conductive_relationships'] : []),
        ...(equipmentRole === 'protection' ? ['protection', 'circuit_protection'] : []),
      ],
      rows: [
        ...ports.flatMap(([role, point]) => [
          [`AC ${role === 'input' ? 'input' : 'output'} power port ${point}`, '110 to 130 VAC'],
          ['Single-phase AC service: ' + role + ' port', point],
          ...wiring.flatMap(([key, generic, specific]) => [
            [`Connection point ${point}.${key} on port ${point}`, 'Field conductor terminal'],
            [`Terminal ${point}.${key}: conductor role`, generic],
            [`Split AC port ${point}: ${specific} terminal`, point + '.' + key],
            [`Terminal ${point}.${key}: terminal mating family`, 'field-lug'],
            [`Terminal ${point}.${key}: working AC voltage`, '300 VAC'],
            [`Terminal ${point}.${key}: AC fault energy withstand`, '300 A²s'],
            ...(key === 'pe'
              ? []
              : [[`Terminal ${point}.${key}: continuous AC current`, '30 A RMS']]),
          ]),
          ...['l1 to neutral', 'l2 to neutral', 'line to line'].flatMap((pair) => [
            [
              `Split AC port ${point} pair ${pair}: voltage`,
              pair === 'line to line' ? '220 to 260 VAC' : '110 to 130 VAC',
            ],
            [`Split AC port ${point} pair ${pair}: frequency`, '58 to 62 Hz'],
          ]),
        ]),
        ...[
          ['equipment role', equipmentRole],
          ['voltage range', '110 to 130 VAC'],
          ['frequency range', '58 to 62 Hz'],
          ['ambient temperature', '0 to 45 °C'],
          ['waveform', 'Sinusoidal'],
          ['continuous real power', '6000 W'],
          ['continuous apparent power', '6000 VA'],
          ['continuous RMS current', '25 A'],
        ].map(([key, value]) => ['Single-phase AC service: ' + key, value]),
        ...(ports.length === 2
          ? wiring.flatMap(([conductor]) => [
              [
                'Conductive contact feed.' + conductor,
                `Connection point ${ports[0][1]}.${conductor} to connection point ${ports[1][1]}.${conductor}`,
              ],
              ...(conductor === 'pe'
                ? []
                : ['l1 to neutral', 'l2 to neutral', 'line to line'].flatMap((pair) => [
                    [
                      `Split AC contact feed.${conductor} pair ${pair}: voltage`,
                      pair === 'line to line' ? '220 to 260 VAC' : '110 to 130 VAC',
                    ],
                    [`Split AC contact feed.${conductor} pair ${pair}: frequency`, '58 to 62 Hz'],
                  ])),
            ])
          : []),
        ...(equipmentRole === 'protection'
          ? [
              ['Circuit breaker pole-a: protected relationship', 'feed.l1'],
              ['Circuit breaker pole-b: protected relationship', 'feed.l2'],
              ...[
                ['sensor wiring', 'Differential on both live lines'],
                ['sensed terminals', 'line.l1, line.l2'],
                ['opened contacts', 'feed.l1, feed.l2'],
                ['operating voltage', '220 to 260 VAC'],
                ['operating frequency', '58 to 62 Hz'],
                ['continuous current', '25 A RMS'],
                ['test waveform', 'Sinusoidal AC'],
                ['test current window', '12 to 45 mA'],
                ['maximum trip current', '25 mA'],
                ['maximum trip time', '0.04 s'],
              ].map(([key, value]) => ['Split AC differential protection: ' + key, value]),
              ...[1, 2].flatMap((line) =>
                [
                  ['sensor wiring', 'Differential line and neutral'],
                  ['sensed line terminal', 'line.l' + line],
                  ['sensed neutral terminal', 'line.n'],
                  ['opened line contact', 'feed.l' + line],
                  ['opened neutral contact', 'feed.n'],
                  ['operating voltage', '110 to 130 VAC'],
                  ['operating frequency', '58 to 62 Hz'],
                  ['continuous current', '25 A RMS'],
                  ['test waveform', 'Sinusoidal AC'],
                  ['test current window', '12 to 45 mA'],
                  ['maximum trip current', line === 1 ? '26 mA' : '28 mA'],
                  ['maximum trip time', '0.04 s'],
                ].map(([key, value]) => [
                  'AC differential protection line ' + line + ': ' + key,
                  value,
                ]),
              ),
              ...(paired
                ? [['Split AC common trip: tripped relationships', 'feed.l1, feed.l2']]
                : []),
              ...extra.map(([key, value]) => [
                'AC breaker application fitted-service: ' + key,
                value,
              ]),
            ]
          : []),
      ],
    });
  const panel = await publication('panel', 'MS-53', [
    ['input', 'line'],
    ['branch.1', 'load'],
  ]);
  const outlet = await publication('outlet', 'MS-54', [['input', 'load']]);
  const breakerRows = [
    ['rating reference pole', 'pole-a'],
    ['standard', 'Fictional Meadow Test Schedule M4'],
    ['application use', 'Primary'],
    ['operating ambient', '15 to 40 °C'],
    ['working voltage', '300 VAC'],
    ['continuous current', '25 A'],
    ['feed direction', 'Line to load'],
    ['line port', 'line'],
    ['series poles', '1'],
    ['phases', '1'],
    ['frequency', '58 to 62 Hz'],
    ['interruption prospective current', '20 to 2500 A'],
    ['interruption voltage', '100 to 300 VAC'],
    ['interruption power factor', '0.1 to 1 PF'],
    ['interruption test basis', 'Published RMS power-factor test'],
    ['total clearing prospective current', '20 to 2500 A'],
    ['total clearing voltage', '100 to 300 VAC'],
    ['total clearing power factor', '0.1 to 1 PF'],
    ['total clearing test basis', 'Published RMS power-factor test'],
    ['total clearing maximum time', '0.017 s'],
    ['total clearing maximum integral', '180 A²s'],
  ];
  const ports = [
    ['input', 'line'],
    ['output', 'load'],
  ];
  const benchCurve = (earliest, latest) => [
    ['time-current curve prospective current', '20 to 2500 A'],
    ['time-current curve voltage', '100 to 300 VAC'],
    ['time-current curve power factor', '0.1 to 1 PF'],
    ['time-current curve test basis', 'Published RMS power-factor test'],
    ['time-current curve thermal state', 'Throughout application'],
    ['time-current curve earliest operation interpolation', 'Linear'],
    ['time-current curve latest total clearing interpolation', 'Linear'],
    ...[20, 2500].flatMap((anchor) => [
      ['time-current curve earliest operation at ' + anchor + ' A', earliest + ' s'],
      ['time-current curve latest total clearing at ' + anchor + ' A', latest + ' s'],
    ]),
  ];
  const breaker = await publication('protection', 'MS-55', ports, [
    ...breakerRows,
    ...benchCurve(0.01, 0.016),
  ]);
  const unpaired = await publication('protection', 'MS-56', ports, breakerRows, false);
  const feeder = await publication('protection', 'MS-57', ports, [
    ...breakerRows.map(([key, value]) =>
      key === 'total clearing maximum time' ? [key, '0.028 s'] : [key, value],
    ),
    ...benchCurve(0.02, 0.027),
  ]);
  const range = (min, max = min) => ({ min, max });
  const base = transfer.cases[0].passport.input;
  const reference = base.architecture.power_topology.ac_system;
  const assumption = reference.requirements.installation.assumption_id;
  const ordinaryRequirements = { ...reference.requirements };
  delete ordinaryRequirements.transitions;
  const design = {
    ...ordinaryRequirements,
    installation: {
      ...ordinaryRequirements.installation,
      branch_residual_protection: 'required',
      residual_limit_ma: 30,
      residual_trip: {
        waveform: 'sinusoidal_ac',
        test_current_ma: range(15, 40),
        maximum_trip_s: 0.06,
      },
    },
    split_phase: { assumption_id: assumption, line_to_line_v: 240 },
    protection_selectivity: {
      version: 'ac-protection-selectivity.v2',
      assumption_id: assumption,
      kind: 'advisory',
    },
    conversion: { inverter: false, charger: false },
    arrangements: ['separate'],
    sources: {
      shore: {
        assumption_id: assumption,
        voltage_v: range(118, 122),
        frequency_hz: range(59, 61),
        waveform: 'sinusoidal',
        bonding: 'bonded',
        real_w: 4800,
        apparent_va: 4800,
        rms_a: 20,
        split_phase: {
          connection: 'split_phase',
          phase_angle_degrees: 180,
          line_to_line_v: range(236, 244),
          l1_a: 20,
          l2_a: 18,
          neutral_a: 16,
        },
      },
    },
    loads: [
      {
        id: 'pump',
        running_w: 480,
        lead_length_m: 1,
        power_factor: 1,
        steady_power_model: 'constant_real_power',
        linear_current: 'sinusoidal_in_phase_with_voltage',
        connection: { allowed: ['l1_l2'], fixed: 'l1_l2' },
        operating_voltage_v: range(220, 260),
        operating_frequency_hz: range(58, 62),
        startup: { kind: 'steady_only' },
      },
    ],
  };
  const point = {
    source: 'shore',
    available_sources: ['shore'],
    active_load_ids: ['pump'],
    charge_enabled: false,
  };
  const cases = [];
  for (const [label, branch, expected, requiredTrip, expectedResidual, connection] of [
    ['published common trip on both live poles', breaker, 'satisfied', 30, 'satisfied', 'l1_l2'],
    [
      'independent poles without common-trip evidence',
      unpaired,
      'unresolved',
      30,
      'satisfied',
      'l1_l2',
    ],
    ['project requires a lower residual limit', breaker, 'satisfied', 20, 'blocked', 'l1_l2'],
    [
      'line 1 sensed with an independent neutral cut',
      breaker,
      'satisfied',
      27,
      'satisfied',
      'l1_neutral',
    ],
    [
      'line 2 pickup exceeds the separate project limit',
      breaker,
      'satisfied',
      27,
      'blocked',
      'l2_neutral',
    ],
    [
      'line 2 sensed with an independent neutral cut',
      breaker,
      'satisfied',
      30,
      'satisfied',
      'l2_neutral',
    ],
  ]) {
    const linePair = connection === 'l1_l2';
    const faultName = linePair ? 'line-pair' : 'line-neutral';
    const service = linePair
      ? design
      : {
          ...design,
          loads: design.loads.map((load) => ({
            ...load,
            connection: { allowed: [connection], fixed: connection },
            operating_voltage_v: range(110, 130),
          })),
        };
    const assignments = { pump: connection };
    const operation = planAcPoint(service, point, 24, undefined, undefined, true);
    const geometry = acInstallationInventory(service, 'separate');
    const roles = new Map(
      geometry.roles.map(({ id, kind }) => [
        id,
        kind === 'shore'
          ? source.record
          : kind === 'panel'
            ? panel.record
            : kind === 'outlet'
              ? outlet.record
              : id === 'ac.branch-protection.pump'
                ? branch.record
                : feeder.record,
      ]),
    );
    const catalog = new Map([...roles.values()].map((record) => [record.id, record]));
    const equipment = Array.from(roles, ([instance_id, item]) => ({
      instance_id,
      component_id: item.id,
    }));
    const origin = reference.leads[0];
    const terminal = (endpoint, conductor) => {
      const record = roles.get(endpoint.instance);
      return {
        endpoint_id: endpoint.instance,
        point_id: acTerminal(record, qualifiedAcProfile(record).ports[endpoint.port], conductor)
          ?.id,
        conductor: acStockConductor(conductor),
        mating_family: 'field-lug',
        mating_verified: true,
      };
    };
    const leads = geometry.segments.flatMap(({ id, duty, from, to, length }) =>
      acSegmentConductors(service, duty, assignments).map((conductor) => ({
        id: id + '.' + conductor,
        conductor,
        from: terminal(from, conductor),
        to: terminal(to, conductor),
        leg: { ...origin.leg, length_m: length, conductor_temperature_c: 40 },
        cable_id: origin.cable_id,
      })),
    );
    const passive = [...catalog.values()].flatMap((record) =>
      (record.conductive_relationships ?? [])
        .filter(({ id }) => id !== 'source-bond')
        .map(({ id }) => ({
          component_id: record.id,
          relationship_id: id,
          resistance_ohm: 0.001,
        })),
    );
    const basis = { ...reference.fitted_operating.basis, passive_contacts: passive };
    const system = {
      version: 'installed-ac-system.v9',
      arrangement: 'separate',
      requirements: {
        ...service,
        installation: { ...service.installation, residual_limit_ma: requiredTrip },
      },
      equipment,
      leads,
      phase_assignments: assignments,
      points: [point],
      point,
      hours: 1,
      fitted_operating: { version: 'fitted-ac-operating.v4', basis },
      automatic_faults: {
        basis: {
          ...reference.automatic_faults.basis,
          cases: [
            {
              id: faultName,
              fault_class: connection,
              fault: { kind: 'bolted' },
              qualification: 'automatic_required',
            },
          ],
          sources: [
            {
              assumption_id: assumption,
              source_instance_id: 'ac.shore',
              component_id: source.record.id,
              port_id: 'inlet',
              mode: 'shore',
              fault_class: connection,
              voltage_v: linePair ? range(236, 244) : range(118, 122),
              frequency_hz: range(59, 61),
              available_s: 0.1,
              dynamics: 'published_rms_pf_test_conditions',
              response: {
                kind: 'series_voltage_source',
                internal: { resistance_ohm: range(0.34, 0.4), reactance_ohm: range(0.12, 0.16) },
              },
            },
          ],
          field_contacts: reference.automatic_faults.basis.field_contacts.map((contact) => ({
            ...contact,
            withstand_a2s: 300,
            working_voltage_v: 300,
            maximum_clearing_s: 0.03,
          })),
          passive_paths: passive.map((row) => ({
            component_id: row.component_id,
            relationship_id: row.relationship_id,
            impedance: { resistance_ohm: range(0.001), reactance_ohm: range(0.0001) },
            withstand_a2s: 300,
            working_voltage_v: 300,
            maximum_clearing_s: 0.03,
          })),
        },
      },
    };
    const fitted = planWithFittedAcLoss(
      system,
      point,
      catalog,
      basis,
      operation,
      undefined,
      0,
      true,
      24,
    );
    system.flow = acOperatingFlow(fitted, undefined, 0, system.hours);
    const input = JSON.parse(JSON.stringify(base));
    input.architecture.power_topology.ac_system = system;
    input.architecture.installation.component_instances = equipment.map(
      ({ instance_id, component_id }) => ({
        id: instance_id,
        component_id,
        status: 'selected',
      }),
    );
    const passport = evaluateInstalledSystem(input, [...catalog.values()]);
    const branchDecisions = passport.decisions.filter(({ id }) =>
      id.startsWith('installed-ac:protection.ac.branch-protection.pump'),
    );
    const energy = passport.decisions.find(({ id }) => id === 'installed-ac:fitted-energy');
    const residualPole =
      connection === 'l1_neutral' ? '.ac_line' : connection === 'l2_neutral' ? '.ac_line_2' : '';
    const residual = passport.decisions.find(
      ({ id }) => id === 'installed-ac:residual.ac.branch-protection.pump' + residualPole,
    );
    const faults = passport.decisions.find(({ id }) => id === 'installed-ac:automatic-faults');
    const linePairAtLoad = faults?.inputs.receipt.sites.find(
      ({ site_id }) => site_id === 'shore/' + faultName + '/ac.outlet.pump/input',
    );
    const applied = branchDecisions.filter(({ inputs }) => inputs.application);
    const coordination = linePairAtLoad?.time_current_coordination;
    const phaseChecks = passport.decisions.filter(
      ({ id }) => id.includes('phase') || id.includes('pair'),
    );
    if (
      applied.length !== (linePair ? 2 : 1) ||
      !applied.every(({ status }) => status === expected) ||
      energy?.status !== 'satisfied' ||
      residual?.status !== expectedResidual ||
      system.flow.delivered_w !== 480 ||
      linePairAtLoad?.effective_envelope_status !== 'satisfied' ||
      linePairAtLoad.status !== (expected === 'satisfied' ? 'satisfied' : 'blocked') ||
      (expected === 'satisfied' &&
        (!coordination?.comparisons.length ||
          !coordination.comparisons.every(({ result }) => result?.status === 'full'))) ||
      (expected === 'unresolved' &&
        coordination?.comparisons.some(({ result }) => result?.status === 'full'))
    )
      throw Error(
        'Fictional fitted split-phase service differed: ' +
          JSON.stringify({
            label,
            energy: energy?.status,
            residual,
            branches: branchDecisions.map(({ id, status }) => ({ id, status })),
            phaseChecks: phaseChecks.map(({ id, status }) => ({ id, status })),
            faults: faults?.status,
            load_fault: linePairAtLoad && {
              status: linePairAtLoad.status,
              envelope: linePairAtLoad.effective_envelope_status,
            },
            coordination: coordination?.comparisons.map(({ result }) => result?.status),
          }),
      );
    cases.push({
      label,
      expected,
      branchDecisions,
      energy,
      residual,
      faults,
      line_pair_at_load: linePairAtLoad,
      phaseChecks,
      passport,
    });
  }
  return { products: [panel, outlet, feeder, breaker, unpaired], cases };
}

async function fictionalTestedCombinationPublicationReceipt() {
  const manufacturer = 'Fictional Quarry Electric';
  const pairedRows = [
    ['arrangement designation', 'Q7'],
    ['condition return', 'One dedicated copper return to the supplying battery.'],
    ['condition feed', 'The house battery is the only supplying source.'],
    ['thermal state', 'Throughout application'],
    ['behavior', 'Backup'],
    ['downstream interruption credit', 'Permitted'],
    ['ambient', '20 to 20 °C'],
    ['voltage', '23 to 25 VDC'],
    ['prospective current', '12 to 180 A'],
    ['time constant', '0.9 to 1.1 ms'],
    ['maximum clearing time', '0.0015 s'],
    ['maximum clearing integral', '45 A²s'],
    ['maximum let-through peak', '110 A'],
    ['maximum let-through integral', '38 A²s'],
    ['maximum tested assembly peak withstand', '125 A'],
    ['maximum tested assembly integral withstand', '50 A²s'],
    ...[
      ['upstream', 'QEU-90'],
      ['downstream', 'QED-45'],
    ].flatMap(([side, part]) => [
      [side + ' manufacturer', manufacturer],
      [side + ' part number', part],
      [side + ' relationship', 'series'],
      [side + ' supplied port', 'line'],
      [side + ' polarity', 'Positive'],
      [side + ' series poles', '1'],
    ]),
  ].map(([key, value]) => ['Tested DC combination q7: ' + key, value]);
  const record = await fictionalPublication({
    id: 'fixture.quarry-backup-pair',
    host: 'fixture-quarry-backup-pair',
    manufacturer,
    model: 'Quarry Feeder Protector',
    code: 'QEU-90',
    category: 'breaker',
    approvedFields: [
      'ports',
      'conductive_relationships',
      'protection',
      'circuit_protection',
      'tested_dc_protection_combinations',
    ],
    rows: [
      ['DC bidirectional power port line', '23 to 28 VDC'],
      ['DC bidirectional power port load', '23 to 28 VDC'],
      ['Conductive contact series', 'Port line to port load'],
      ['Circuit breaker supply: protected relationship', 'series'],
      ...[
        ['standard', 'Fictional Quarry Q7 Bench Protocol'],
        ['application use', 'Primary'],
        ['operating ambient', '15 to 30 °C'],
        ['working voltage', '28 VDC'],
        ['continuous current', '90 A'],
        ['feed direction', 'Line to load'],
        ['line polarity', 'Positive'],
        ['line port', 'line'],
        ['series poles', '1'],
        ['interruption prospective current', '12 to 240 A'],
        ['interruption voltage', '23 to 28 VDC'],
        ['interruption DC time constant', '0.9 to 1.1 ms'],
      ].map(([key, value]) => ['DC breaker application bench-q7: ' + key, value]),
      ...pairedRows,
    ],
  });
  const [combination] = record.record.tested_dc_protection_combinations;
  if (
    combination.version !== 'tested-dc-protection-combination.v2' ||
    Object.hasOwn(combination, 'fitted_arrangement_digest') ||
    Object.hasOwn(combination.upstream, 'application_index') ||
    combination.upstream.component_id !== 'fictional-quarry-electric.qeu-90' ||
    combination.downstream.component_id !== 'fictional-quarry-electric.qed-45' ||
    combination.tested_arrangement.id !== 'q7' ||
    combination.tested_arrangement.conditions.length !== 2 ||
    combination.clearing.maximum_s !== 0.0015 ||
    combination.let_through.maximum_peak_a !== 110
  )
    throw Error(
      'Fictional backup combination did not preserve the manufacturer-owned pair and test arrangement.',
    );
  return {
    product: record,
    published_test: combination,
    installation_safety: 'not_evaluated',
  };
}

async function fictionalInverterCoordinationReceipt(fittedAc, transfer) {
  const manufacturer = 'Fictional Rowan Power';
  const link = await fictionalPublication({
    id: 'fixture.rowan-coordination-link',
    host: 'fixture-rowan-coordination-link',
    manufacturer,
    model: 'Rowan Pair Link',
    code: 'RL-19',
    category: 'other',
    approvedFields: ['connection_points'],
    rows: [
      ['Signal connection point primary', 'Mating connector'],
      ['Signal connection point secondary', 'Mating connector'],
    ],
  });
  const inverter = (role, code, peer, firmware, watts) =>
    fictionalPublication({
      id: 'fixture.rowan-' + role,
      host: 'fixture-rowan-' + role,
      manufacturer,
      model: 'Rowan Inverter ' + role,
      code,
      category: 'other',
      approvedFields: [
        'ports',
        'connection_points',
        'capabilities',
        'power_paths',
        'ac_equipment',
        ...(role === 'primary' ? ['conductive_relationships'] : []),
        'physical_connection_model',
      ],
      rows: [
        ['AC output power port output', '112 to 126 VAC'],
        ['DC input power port battery', '20 to 29 VDC'],
        ['Signal connection point communications', 'Mating connector'],
        ['AC inverter: regulated output voltage', '112 to 126 VAC'],
        ['AC inverter: regulated output frequency', '59 to 61 Hz'],
        ...[
          ['l', 'Line'],
          ['n', 'Neutral'],
          ['pe', 'Protective earth'],
        ].flatMap(([id, conductor]) => [
          ['Connection point output.' + id + ' on port output', 'Field conductor terminal'],
          ['Terminal output.' + id + ': conductor role', conductor],
          ...(id === 'pe'
            ? []
            : [['Terminal output.' + id + ': continuous AC current', '18 A RMS']]),
        ]),
        ...(role === 'primary'
          ? [
              [
                'Conductive contact output-bond',
                'Connection point output.n to connection point output.pe',
              ],
              ['AC connection service: bond relationship', 'output-bond'],
            ]
          : []),
        ['AC inversion path invert', 'From battery to output'],
        ...[
          ['equipment role', 'inverter'],
          ['output port', 'output'],
          ['dc port', 'battery'],
          ['voltage range', '112 to 126 VAC'],
          ['frequency range', '59 to 61 Hz'],
          ['ambient temperature', '0 to 45 °C'],
          ['waveform', 'Sinusoidal'],
          ['continuous real power', '1500 W'],
          ['continuous apparent power', '1500 VA'],
          ['continuous RMS current', '13 A'],
        ].map(([key, value]) => ['Single-phase AC service: ' + key, value]),
        ['Inverter: path', 'invert'],
        ['Inverter: continuous rating', '1500 W, 1500 VA, 13 A RMS'],
        ['Inverter: battery voltage', '20 to 29 VDC'],
        ['Inverter: maximum battery current', '85 A'],
        ['Inverter: fixed efficiency', '90%'],
        ...[
          ['configuration designation', 'rowan-group'],
          ['role', role],
          ['arrangement', 'Same phase parallel'],
          ['phase', '0 degrees'],
          ['compatible firmware revisions', firmware],
          ['communication accessory manufacturer', manufacturer],
          ['communication accessory part number', 'RL-19'],
          ['inverter communication point', 'communications'],
          ['accessory communication point', role],
          ['synchronization', 'Requires communication'],
          ['unavailable peer response', 'Group service unavailable'],
          ['maximum group real power', watts + ' W'],
          ['maximum group apparent power', '2600 VA'],
          ['common output share', role === 'primary' ? '60 %' : '40 %'],
          ['common output voltage', '120 VAC'],
          ['peer companion manufacturer', manufacturer],
          ['peer companion part number', peer],
        ].map(([key, value]) => ['AC coordination matched: ' + key, value]),
      ],
    });
  const primary = await inverter('primary', 'RQ-10', 'RQ-11', '7.2', 2500);
  const secondary = await inverter('secondary', 'RQ-11', 'RQ-10', '8.3', 2300);
  const catalog = new Map([link, primary, secondary].map(({ record }) => [record.id, record]));
  const equipment = [
    { instance_id: 'ac.inverter', component_id: primary.record.id },
    { instance_id: 'ac.inverter.secondary', component_id: secondary.record.id },
    { instance_id: 'ac.coordination-link', component_id: link.record.id },
  ];
  const association = {
    equipment_id: 'ac.coordination-link',
    connections: [
      {
        inverter_instance_id: 'ac.inverter',
        inverter_point_id: 'communications',
        accessory_point_id: 'primary',
      },
      {
        inverter_instance_id: 'ac.inverter.secondary',
        inverter_point_id: 'communications',
        accessory_point_id: 'secondary',
      },
    ],
  };
  const cases = [
    ['reviewed compatible units and hardware link', '8.3', 'available', 'satisfied'],
    ['unlisted firmware', '8.1', 'available', 'blocked'],
    ['installed link unavailable', '8.3', 'unavailable', 'blocked'],
  ].map(([label, firmware, communication, expected]) => {
    const system = {
      equipment,
      coordination_link: association,
      requirements: {
        coordinated_inverters: {
          assumption_id: 'project.rowan-commissioned-link',
          configuration_id: 'rowan-group',
          arrangement: 'same_phase_parallel',
          communication_component_id: link.record.id,
          primary: { component_id: primary.record.id, firmware_id: '7.2' },
          secondary: { component_id: secondary.record.id, firmware_id: firmware },
        },
      },
    };
    const point = {
      source: 'inverter',
      charge_enabled: false,
      active_load_ids: [],
      coordination: { communication, primary: 'available', secondary: 'available' },
    };
    const result = qualifyAcCoordination(system, point, catalog);
    if (
      result?.status !== expected ||
      (expected === 'satisfied' &&
        (result.maximum_group_w !== 2300 || result.maximum_group_va !== 2600))
    )
      throw Error(
        `Fictional inverter coordination differs for ${label}: ${JSON.stringify(result)}`,
      );
    return { label, expected, system, point, result };
  });
  const fitted = await fittedCoordinatedInverterReceipt(
    { primary, secondary, link, cases },
    fittedAc,
    transfer,
  );
  return {
    products: [primary, secondary, link],
    cases,
    fitted,
    installation_safety: 'not_evaluated',
  };
}

async function fittedCoordinatedInverterReceipt(
  { primary, secondary, link, cases },
  fittedAc,
  transfer,
) {
  const groupPanel = await fictionalPublication({
    id: 'fixture.rowan-common-bus',
    host: 'fixture-rowan-common-bus',
    manufacturer: 'Fictional Rowan Power',
    model: 'Rowan Parallel Collector',
    code: 'RP-55',
    category: 'other',
    approvedFields: [
      'ports',
      'ac_equipment',
      'connection_points',
      'physical_connection_model',
      'conductive_relationships',
    ],
    rows: [
      ['AC input power port common', '112 to 126 VAC'],
      ['AC output power port branch-a', '112 to 126 VAC'],
      ['AC output power port branch-b', '112 to 126 VAC'],
      ...[
        ['equipment role', 'panel'],
        ['input port', 'common'],
        ['branch.1 port', 'branch-a'],
        ['branch.2 port', 'branch-b'],
        ['voltage range', '112 to 126 VAC'],
        ['frequency range', '59 to 61 Hz'],
        ['ambient temperature', '0 to 45 °C'],
        ['waveform', 'Sinusoidal'],
        ['continuous real power', '3000 W'],
        ['continuous apparent power', '3000 VA'],
        ['continuous RMS current', '25 A'],
      ].map(([key, value]) => ['Single-phase AC service: ' + key, value]),
      ...['common', 'branch-a', 'branch-b'].flatMap((port) =>
        [
          ['l', 'Line'],
          ['n', 'Neutral'],
          ['pe', 'Protective earth'],
        ].flatMap(([id, conductor]) => [
          ['Connection point ' + port + '.' + id + ' on port ' + port, 'Field conductor terminal'],
          ['Terminal ' + port + '.' + id + ': conductor role', conductor],
          ...(id === 'pe'
            ? []
            : [['Terminal ' + port + '.' + id + ': continuous AC current', '30 A RMS']]),
          ...(port === 'common'
            ? []
            : [
                [
                  'Conductive contact ' + port + '.' + id,
                  'Connection point ' + port + '.' + id + ' to connection point common.' + id,
                ],
              ]),
        ]),
      ),
    ],
  });
  const input = JSON.parse(JSON.stringify(transfer.cases[0].passport.input));
  const topology = input.architecture.power_topology;
  const reference = topology.ac_system;
  const base = { ...reference.requirements };
  delete base.transitions;
  const [a, b] = [primary.record, secondary.record];
  const [branchPanel, breaker, outlet] = [
    transfer.panel.record,
    fittedAc.grounding.products[1].record,
    fittedAc.products[2].record,
  ];
  const assume = cases[0].system.requirements.coordinated_inverters.assumption_id;
  input.assumptions.push({
    id: assume,
    origin: 'project',
    statement:
      'The matched firmware and measured link continuity are independently commissioned. Separate copper routes join at one common bus. The test load takes 300 W at unity power factor.',
  });
  const returns = [];
  for (const entry of cases) {
    const design = {
      ...base,
      sources: {},
      arrangements: ['separate'],
      conversion: { inverter: true, charger: false },
      coordinated_inverters: entry.system.requirements.coordinated_inverters,
    };
    const selection = acInstallationInventory(design, 'separate');
    const roleProducts = new Map(
      selection.roles.map(({ id, kind }) => [
        id,
        id === 'ac.inverter'
          ? a
          : id === 'ac.inverter.secondary'
            ? b
            : id === 'ac.coordination-panel'
              ? groupPanel.record
              : kind === 'panel'
                ? branchPanel
                : kind === 'protection'
                  ? breaker
                  : outlet,
      ]),
    );
    roleProducts.set('ac.coordination-link', link.record);
    const inventory = Array.from(roleProducts, ([instance_id, product]) => ({
      instance_id,
      component_id: product.id,
    }));
    const catalog = new Map([...roleProducts.values()].map((record) => [record.id, record]));
    const referenceLead = reference.leads[0];
    const terminal = (end, key, conductor) => ({
      endpoint_id: end.instance,
      point_id: roleProducts.get(end.instance).ac_equipment.ports[end.port] + '.' + key,
      conductor,
      mating_family: 'field-lug',
      mating_verified: true,
    });
    const leads = selection.segments.flatMap(({ id, from, to, length }) =>
      [
        ['l', 'ac_line'],
        ['n', 'ac_neutral'],
        ['pe', 'protective_earth'],
      ].map(([key, conductor]) => ({
        id: id + '.' + conductor,
        conductor,
        from: terminal(from, key, conductor),
        to: terminal(to, key, conductor),
        leg: { ...referenceLead.leg, length_m: length },
        cable_id: referenceLead.cable_id,
      })),
    );
    const basis = {
      ...reference.fitted_operating.basis,
      passive_contacts: [
        ...reference.fitted_operating.basis.passive_contacts,
        ...['branch-a', 'branch-b'].flatMap((port) =>
          ['l', 'n'].map((pole) => ({
            component_id: groupPanel.record.id,
            relationship_id: port + '.' + pole,
            resistance_ohm: 0.001,
          })),
        ),
      ],
    };
    const point = { ...entry.point, active_load_ids: design.loads.map(({ id }) => id) };
    const system = {
      version: 'installed-ac-system.v9',
      arrangement: 'separate',
      requirements: design,
      equipment: inventory,
      leads,
      points: [point],
      point,
      hours: 1,
      fitted_operating: { version: 'fitted-ac-operating.v4', basis },
      automatic_faults: {
        basis: {
          ...reference.automatic_faults.basis,
          // The bench records support normal operating share. They provide no
          // jointly applicable short-circuit response for this installation.
          sources: [],
        },
      },
      coordination_link: entry.system.coordination_link,
    };
    const nominal = planAcPoint(design, point, 24, qualifiedAcProfile(a), undefined, true);
    if (!nominal)
      throw Error('Fictional Rowan inversion lacks its ordinary published base rating.');
    const fitted = planWithFittedAcLoss(
      system,
      point,
      catalog,
      basis,
      nominal,
      undefined,
      0,
      true,
      24,
    );
    system.flow = acOperatingFlow(fitted, undefined, 0, system.hours);
    topology.ac_system = system;
    input.architecture.installation.component_instances = inventory.map(
      ({ instance_id, component_id }) => ({
        id: instance_id,
        component_id,
        status: 'selected',
      }),
    );
    const passport = evaluateInstalledSystem(input, [...catalog.values()]);
    const authority = passport.decisions.find(
      ({ id }) => id === 'installed-ac:coordination-authority',
    );
    const energy = passport.decisions.find(({ id }) => id === 'installed-ac:fitted-energy');
    const operating = passport.decisions.find(
      ({ id }) => id === 'installed-ac:operating.parallel_inverter_operation',
    );
    const contributors = system.flow.coordinated_inverters;
    const share =
      contributors?.[0].ac_output_a / contributors?.reduce((sum, row) => sum + row.ac_output_a, 0);
    if (
      authority?.status !== entry.expected ||
      energy?.status !== entry.expected ||
      operating?.status !== entry.expected ||
      (entry.expected === 'satisfied' &&
        (contributors?.length !== 2 ||
          !Number.isFinite(share) ||
          Math.abs(share - 0.6) > Number.EPSILON ||
          system.flow.delivered_w !== 300 ||
          energy.inputs.sections.length === 0)) ||
      (entry.expected === 'blocked' && contributors !== undefined)
    )
      throw Error(
        'Fictional fitted coordinated inverter comparison differed: ' +
          JSON.stringify({
            case: entry.label,
            authority,
            energy,
            operating,
            contributors,
            share,
          }),
      );
    returns.push({
      label: entry.label,
      expected: entry.expected,
      authority,
      energy,
      operating,
      contributors,
      passport,
    });
  }
  return { group_panel: groupPanel, cases: returns };
}

async function fictionalExclusionControlReceipt() {
  const control = await fictionalPublication({
    id: 'fixture.sedge-key-exchange',
    host: 'fixture-sedge-key-exchange',
    manufacturer: 'Fictional Sedge Controls',
    model: 'Tandem Key Station',
    code: 'SK-22',
    category: 'other',
    approvedFields: ['operating_exclusion_controls'],
    rows: [
      ['Exclusion control exchange: control kind', 'Interlock'],
      ['Exclusion control exchange: state coverage', 'All permitted states'],
      ['Exclusion control exchange: state compressor-active', 'compressor-key'],
      ['Exclusion control exchange: state lift-active', 'lift-key'],
      ['Exclusion control exchange: state stored', 'None'],
      [
        'Exclusion control exchange: coupling compressor-key manufacturer',
        'Fictional Quarry Electric',
      ],
      ['Exclusion control exchange: coupling compressor-key part number', 'QED-45'],
      ['Exclusion control exchange: coupling compressor-key relationship', 'series'],
      ['Exclusion control exchange: coupling lift-key manufacturer', 'Fictional Quarry Electric'],
      ['Exclusion control exchange: coupling lift-key part number', 'QEU-90'],
      ['Exclusion control exchange: coupling lift-key relationship', 'series'],
    ],
  });
  const demand = ['compressor', 'lift', 'lighting'];
  const linked = [
    { output_id: 'compressor-key', demand_id: 'compressor' },
    { output_id: 'lift-key', demand_id: 'lift' },
  ];
  const expected = [
    { id: 'compressor-active', demandIds: ['lighting', 'compressor'] },
    { id: 'lift-active', demandIds: ['lighting', 'lift'] },
    { id: 'stored', demandIds: ['lighting'] },
  ];
  const expectedCases = [
    ['complete control assignment', linked, expected],
    ['one mechanical output unassigned', linked.slice(0, 1), null],
    [
      'both mechanical outputs assigned to the same load',
      [linked[0], { ...linked[1], demand_id: 'compressor' }],
      null,
    ],
  ];
  const cases = expectedCases.map(([label, links, expectedStates]) => {
    const reviewedControl = hasCurrentCanonicalVerification(control.record)
      ? control.record.operating_exclusion_controls?.[0]
      : undefined;
    const states = captiveKeyStates(reviewedControl, demand, links) ?? null;
    if (artifactDigest(states) !== artifactDigest(expectedStates))
      throw Error(`Fictional control scenarios differ for ${label}`);
    return { label, links, expected_states: expectedStates, states };
  });
  return { control, demand, cases, installation_safety: 'not_evaluated' };
}

async function fictionalFittedTerminationReceipt() {
  const product = await fictionalPublication({
    id: 'fixture.fitted-termination',
    host: 'fixture-terminated-pair',
    manufacturer: 'Fictional Vale Terminals',
    model: 'Mountable Terminal',
    code: 'VT-10',
    category: 'other',
    approvedFields: ['dimensions_mm', 'ports', 'connection_points', 'installation_requirements'],
    rows: [
      ['DC bidirectional power port terminal', '18 to 36 VDC'],
      ['Connection point stud on port terminal', 'Field conductor terminal'],
      ['Connection point stud tightening torque', '4 to 5 N·m'],
      [
        'Installation termination stud',
        'stud-and-nut; accepts ring-lug; torque required; no separately required fasteners',
      ],
      ['Outer dimensions (h x w x d)', '50 x 30 x 20 mm'],
      ['Mounting position upright', 'Body axes xyz; permitted surface: bulkhead'],
      ['Clearance for upright: all faces', 'None required'],
    ],
  });
  const endpoints = ['feed', 'branch'];
  const component = product.record.id;
  const cases = [
    [
      'measured route with approved construction and torque',
      2,
      'ring-lug',
      4.5,
      ['satisfied', 'satisfied', 'satisfied'],
    ],
    [
      'measured length, terminal construction and torque disagree',
      3,
      'fork',
      7,
      ['blocked', 'blocked', 'blocked'],
    ],
    ['torque unavailable', 2, 'ring-lug', undefined, ['satisfied', 'satisfied', 'unresolved']],
  ].map(([label, measured, construction, torque, expected]) => {
    const plan = {
      version: 'proposed-installation.v2',
      id: 'fixture.run-plan',
      assumption_id: 'project.measured-run',
      locations: [
        {
          id: 'panel',
          surface_kind: 'bulkhead',
          volume: { origin_mm: [0, 0, 0], size_mm: [200, 100, 80] },
          obstructions: [],
        },
      ],
      placements: endpoints.map((instance_id, index) => ({
        instance_id,
        component_id: component,
        location_id: 'panel',
        orientation_id: 'upright',
        origin_mm: [100 * index, 0, 0],
      })),
      fixed_placements: [],
      routes: [
        {
          conductor_id: 'wire:positive',
          assumption_id: 'project.measured-run',
          length: { kind: 'measured', one_way_m: measured },
          location_ids: ['panel'],
        },
      ],
      terminations: endpoints.map((id) => ({
        conductor_id: 'wire:positive',
        endpoint_id: id + '-port',
        point_id: 'stud',
        construction: id === 'branch' ? construction : 'ring-lug',
      })),
      purchasing: [],
      fitted_parts: [],
      settings: [],
      commissioning: [],
    };
    const input = {
      architecture: {
        installation: {
          id: 'fixture.termination',
          name: 'Fitted terminal circuit',
          status: 'selected',
          schema_version: '1.0.0',
          component_instances: endpoints.map((id) => ({
            id,
            component_id: component,
            status: 'selected',
          })),
        },
        power_topology: {
          domains: [{ id: 'house', kind: 'dc', nominal_voltage_v: 24 }],
          bindings: endpoints.map((instance_id) => ({
            id: instance_id + '-port',
            instance_id,
            port_id: 'terminal',
            domain_id: 'house',
          })),
          edges: [{ id: 'wire', kind: 'wire', from: 'feed-port', to: 'branch-port' }],
          fitted_conductors: [
            {
              wire_edge_id: 'wire',
              outgoing: { length_m: 2, area_mm2: 4, material: 'copper', insulation_type: 'xlpe' },
              terminations: [
                {
                  endpoint_id: 'feed-port',
                  point_id: 'stud',
                  conductor: 'positive',
                  torque_nm: 4.5,
                },
                {
                  endpoint_id: 'branch-port',
                  point_id: 'stud',
                  conductor: 'positive',
                  ...(torque === undefined ? {} : { torque_nm: torque }),
                },
              ],
            },
          ],
          proposed_installation: plan,
        },
      },
      requirements: {
        id: 'fixture.termination.requirements',
        house_domain_id: 'house',
        supplies: [],
        battery_banks: [],
        load_states: [],
      },
      assumptions: [
        {
          id: 'project.measured-run',
          origin: 'project',
          statement:
            'Measured bay and wire route, with explicitly selected lug construction and fastening inputs.',
        },
      ],
    };
    const catalog = [product.record];
    const replay = replayEngineeringPassport(evaluateInstalledSystem(input, catalog), catalog);
    if (!replay.ok) throw Error(replay.message);
    const subjects = [
      '["connection","wire:positive","route"]',
      '["connection","wire:positive:branch-port","termination"]',
      '["connection","wire:positive:branch-port","torque"]',
    ];
    const findings = subjects.map((id) =>
      replay.passport.practical_installation.findings.find((item) => item.id === id),
    );
    if (findings.some((item, index) => item?.status !== expected[index]))
      throw Error(`Fictional termination checks differ for ${label}: ${JSON.stringify(findings)}`);
    return { label, expected, findings, passport: replay.passport };
  });
  return { product, cases };
}

async function replayFittedTestPublications() {
  // The fixtures authenticate ordinary review then exercise the public fitted
  // evaluator. Export from this checkout so receipts cannot drift from tests.
  const root = await mkdtemp(join(destination, 'fixture-receipts-'));
  if (dirname(root) !== destination || !basename(root).startsWith('fixture-receipts-'))
    throw Error('Unexpected fitted fixture receipt directory.');
  // Keep each file, test selection, and exported receipt together. A passing
  // filtered runner cannot seal an archive when the source test was omitted.
  const coverage = [
    [
      'packages/engineering-core/tests/e1-fitted-reference.test.ts',
      [['ordinary fixed conversion efficiency', 'ordinary-fitted-fixed-dc-efficiency']],
    ],
    [
      'packages/engineering-core/tests/e6c2-dc-faults.test.ts',
      [
        ['grants only the exact tested backup', 'ordinary-fitted-tested-dc'],
        ['qualifies a fitted feeder with interlock true', 'ordinary-fitted-captive-key'],
      ],
    ],
    [
      'packages/engineering-core/tests/conditional-engineering.test.ts',
      [['uses a verified ordinary contact publication', 'ordinary-fitted-contact-carry']],
    ],
    [
      'packages/engineering-core/tests/installed-circuit.test.ts',
      [
        [
          'uses an independently verified ordinary fuse-holder assembly',
          'ordinary-fitted-fuse-holder',
          'ordinary-fitted-ac-fuse-holder',
        ],
        [
          'uses an ordinary reviewed breaker service curve',
          'ordinary-fitted-breaker-service-curve',
        ],
        ['enforces load_control states', 'ordinary-fitted-electrical-control'],
      ],
    ],
    [
      'packages/engineering-core/tests/e6d-completion.test.ts',
      [
        ['split transfer and timed-assist publication', 'ordinary-fitted-timed-assist'],
        ['qualifies a verified ordinary split inverter', 'ordinary-fitted-timed-inversion'],
        ['ordinary verified opposed inverter pair', 'ordinary-fitted-timed-opposed-inverters'],
      ],
    ],
    [
      'packages/engineering-core/tests/e6b-shared-conductors.test.ts',
      [['ordinary source-rated parallel terminals', 'ordinary-fitted-parallel-conductors']],
    ],
    [
      'packages/ingestion-runtime/tests/job-service.test.ts',
      [
        ['ordinary reviewed charger through', 'ordinary-fitted-charger-battery'],
        [
          'replays reviewed source, role and operating mode',
          'ordinary-functional-environment',
          'ordinary-functional-firmware',
        ],
        ['explicit reviewed terminal roles', 'ordinary-fitted-functional-terminal-roles'],
        ['ordinary published inverter charger', 'ordinary-fitted-functional-shore-budget'],
        ['verified way count', 'ordinary-fitted-distribution-ways'],
      ],
    ],
    [
      'packages/ingestion-runtime/tests/wave2-source-review.test.ts',
      [
        [
          'shunt measurement scope',
          'ordinary-fitted-monitor-shunt',
          'ordinary-fitted-monitor-direct-current',
        ],
      ],
    ],
    [
      'packages/ingestion/tests/pdf-layout-production-path.test.ts',
      [
        ['uses admitted module reverse', 'ordinary-fitted-pv-reverse'],
        ['ordinary reviewed connector inventory', 'ordinary-fitted-connector-inventory'],
        [
          'ordinary exact companion, interface and negative function declarations',
          'ordinary-product-fit-inventory',
        ],
      ],
    ],
  ];
  const groups = coverage.flatMap(([, tests]) => tests);
  try {
    const pattern = groups.map(([selector]) => selector).join('|');
    const ids = groups.flatMap(([, ...receipts]) => receipts).sort();
    execFileSync(
      process.execPath,
      [
        join(repository, 'node_modules', 'vitest', 'vitest.mjs'),
        'run',
        ...coverage.map(([file]) => file),
        '-t',
        pattern,
      ],
      {
        cwd: repository,
        env: { ...process.env, WAVE3_ENGINEERING_PROOFS: root },
        stdio: 'inherit',
      },
    );
    return await Promise.all(
      ids.map(async (id) => {
        const bytes = await readFile(join(root, id + '.json'));
        return { id, bytes: bytes.length, sha256: hash(bytes), receipt: JSON.parse(bytes) };
      }),
    );
  } finally {
    await rm(root, { recursive: true });
  }
}

async function fictionalInstalledCommunicationReceipt() {
  const manufacturer = 'Fictional Tarn Instruments';
  const publication = (id, model, code, statement) =>
    fictionalPublication({
      id: 'fixture.tarn-' + id,
      host: 'fixture-tarn-' + id,
      manufacturer,
      model,
      code,
      category: 'other',
      approvedFields: ['interaction_endpoints'],
      rows: [
        ['Communication interface local', 'Present'],
        ['Local data exchange', statement],
      ],
    });
  const sends =
    'The Local interface publishes Sample Count to the Tarn Display TD-44 in direct mode.';
  const receives =
    'The Local interface consumes Sample Count from the Tarn Counter TC-43 in direct mode.';
  const source = await publication('counter', 'Tarn Counter', 'TC-43', sends);
  const sink = await publication('display', 'Tarn Display', 'TD-44', receives);
  const catalog = [source.record, sink.record];
  const sourceIds = [source.product_sources[0].id, sink.product_sources[0].id];
  const rawWitnesses = [source, sink].map((item) =>
    item.qualified_facts.find((fact) => fact.metadata.source_label === 'Local data exchange'),
  );
  if (
    rawWitnesses.some(
      (fact, index) =>
        fact?.metadata.raw_value !== [sends, receives][index] ||
        fact?.metadata.applicability.kind !== 'exact_mpn_or_sku',
    )
  )
    throw Error('The fictional relationship does not bind both retained exact source claims.');
  const factIds = rawWitnesses.map((fact) => fact.id);
  const normalized_participants = ['source', 'consumer'].map((id, index) => ({
    id,
    role: id,
    reference: {
      kind: 'interaction_endpoint',
      component_id: catalog[index].id,
      endpoint_id: 'local',
    },
  }));
  // An explicit reviewed interpretation binds the two independent publisher
  // statements. The ordinary endpoint intake does not infer this relationship.
  const relationship = {
    schema_version: '1.0',
    id: 'fixture.tarn.sample-count',
    relationship_kind: 'information_sharing',
    assertion: 'positive',
    participants: normalized_participants.map(({ reference, role }) => ({
      ref: reference.component_id,
      endpoint_id: 'local',
      kind: 'interaction_endpoint',
      role,
    })),
    normalized_participants,
    scope: 'exact_product',
    information: [
      {
        direction: 'exposes',
        participant_ref: source.record.id,
        term: 'Sample Count',
        raw_wording: sends,
      },
      {
        direction: 'consumes',
        participant_ref: sink.record.id,
        term: 'Sample Count',
        raw_wording: receives,
      },
    ],
    normalized_information: [
      {
        id: 'publish.count',
        direction: 'exposes',
        participant_id: 'source',
        term: 'Sample Count',
        raw_wording: sends,
      },
      {
        id: 'consume.count',
        direction: 'consumes',
        participant_id: 'consumer',
        term: 'Sample Count',
        raw_wording: receives,
      },
    ],
    evidence: {
      source_ids: sourceIds,
      fact_ids: factIds,
      applicability: catalog.map((record) => ({
        scope: 'exact_product',
        ref: record.id,
        manufacturer: record.manufacturer,
        model: record.model,
      })),
    },
    state: 'verified',
  };
  const review = {
    schema_version: '1.0',
    id: 'review.fixture-tarn-sample-count',
    relationship_id: relationship.id,
    candidate_id: 'candidate.fixture-tarn-sample-count',
    decision: 'approved',
    reviewer_id: 'reviewer.fictional-relationship',
    reviewed_at: '2026-12-13T12:00:00Z',
    expected_snapshot: canonicalInteractionRelationshipSnapshot(relationship),
    evidence_acknowledged: true,
    source_ids: sourceIds,
    fact_ids: factIds,
  };
  const promotion = proposeCanonicalInteractionRelationship({
    current: relationship,
    review,
    componentReferenceResolver: (id) => catalog.some((item) => item.id === id),
    endpointReferenceResolver: (id, endpoint) =>
      catalog.some(
        (item) => item.id === id && item.interaction_endpoints?.some(({ id }) => id === endpoint),
      ),
  });
  if (promotion.status !== 'proposed')
    throw Error(
      `Fictional independent relationship was not admitted: ${JSON.stringify(promotion.issues)}`,
    );
  const ids = ['counter', 'display'];
  const target = (id) => ({
    kind: 'interaction_endpoint',
    endpoint: { instance_id: id, endpoint_id: 'local' },
  });
  const cases = [
    ['connected endpoints', 'connected', 'satisfied'],
    ['installed connection disconnected', 'disconnected', 'unknown'],
  ].map(([label, state, expected]) => {
    const reference_system = {
      schema_version: '0.1.0',
      id: 'fixture.tarn-installation',
      name: 'Tarn instrument installation',
      status: 'installed',
      component_instances: ids.map((id, index) => ({
        id,
        component_id: catalog[index].id,
        status: 'installed',
      })),
      interaction_relationships: [
        {
          id: 'project.tarn-link',
          kind: 'direct',
          participants: ids.map((instance_id) => ({
            endpoint: { instance_id, endpoint_id: 'local' },
          })),
          state,
        },
      ],
    };
    const evaluated = evaluateInstalledInteraction({
      relationship: promotion.proposal,
      reference_system,
      catalog,
      mappings: normalized_participants.map(({ id }, index) => ({
        participant_id: id,
        target: target(ids[index]),
      })),
      selected_topology: { kind: 'direct', relationship_id: 'project.tarn-link' },
    });
    const interaction = interpretInstalledCommunicationSystem({
      interactions: [{ reviewed_relationship: promotion.proposal, evaluation: evaluated }],
    });
    const result = evaluateInstalledCommunicationRequirements({
      requirements: [
        {
          id: 'project.sample-count',
          kind: 'information',
          term: 'Sample Count',
          source: target('counter'),
          consumer: target('display'),
        },
      ],
      interpretation: interaction,
    });
    if (result.results[0]?.status !== expected)
      throw Error(
        `Fictional installed communication result differs for ${label}: ${JSON.stringify(result)}`,
      );
    return { label, expected, reference_system, evaluated, result };
  });
  return {
    products: [source, sink],
    review,
    promotion,
    cases,
    installation_safety: 'not_evaluated',
  };
}

async function fictionalInstalledControlReceipt() {
  const manufacturer = 'Fictional Fenwick Controls';
  const editions = [
    {
      id: 'controller',
      model: 'Fenwick Operator',
      code: 'FO-18',
      claims: [
        ['Remote control action', 'The local socket sends Stop Charge to Fenwick Regulator FR-21.'],
        ['Commissioning arrangement', 'Stop Charge requires operator control mode Armed.'],
      ],
    },
    {
      id: 'regulator',
      model: 'Fenwick Regulator',
      code: 'FR-21',
      claims: [
        [
          'Accepted control action',
          'Firmware 4.2 accepts Stop Charge from Fenwick Operator FO-18.',
        ],
      ],
    },
    {
      id: 'relay',
      model: 'Fenwick Link',
      code: 'FL-20',
      claims: [
        [
          'Control signal routing',
          'Stop Charge between FO-18 and FR-21 requires Fenwick Link FL-20 on the shared network.',
        ],
      ],
    },
  ];
  const products = [];
  for (const { id, model, code, claims } of editions) {
    products.push(
      await fictionalPublication({
        id: 'fixture.fenwick-' + id,
        host: 'fixture-fenwick-' + id,
        manufacturer,
        model,
        code,
        category: 'other',
        approvedFields: ['interaction_endpoints'],
        rows: [['Communication interface local', 'Present'], ...claims],
      }),
    );
  }
  const catalog = products.map(({ record }) => record);
  const exact = (product, label, wording) => {
    const fact = product.qualified_facts.find((item) => item.metadata.source_label === label);
    if (
      fact?.metadata.raw_value !== wording ||
      fact.metadata.applicability.kind !== 'exact_mpn_or_sku'
    )
      throw Error('The reviewed control relationship lacks its exact publisher claim.');
    return {
      source_ids: [product.product_sources[0].id],
      fact_ids: [fact.id],
      raw_wording: wording,
    };
  };
  const claims = editions.map(({ claims }, index) =>
    claims.map(([label, wording]) => exact(products[index], label, wording)),
  );
  const [[sends, armed], [firmware], [network]] = claims;
  const claimsFor = (...items) => ({
    source_ids: [...new Set(items.flatMap((item) => item.source_ids))],
    fact_ids: items.flatMap((item) => item.fact_ids),
  });
  const normalized_participants = editions.map(({ id }, i) => ({
    id,
    role: id,
    reference: { kind: 'interaction_endpoint', component_id: catalog[i].id, endpoint_id: 'local' },
  }));
  const relationship = {
    schema_version: '1.0',
    id: 'fixture.fenwick-stop-charge',
    relationship_kind: 'control_interaction',
    scope: 'exact_product',
    state: 'verified',
    assertion: 'positive',
    normalized_participants,
    participants: normalized_participants.map(({ role, reference }) => ({
      ref: reference.component_id,
      endpoint_id: reference.endpoint_id,
      kind: 'interaction_endpoint',
      role,
    })),
    control_claims: [
      {
        id: 'stop-charge',
        controller_participant_id: 'controller',
        target_participant_id: 'regulator',
        action: 'Stop Charge',
        ...claimsFor(sends, firmware),
        raw_wording: sends.raw_wording,
      },
    ],
    applicability: [
      {
        id: 'regulator-firmware',
        target_participant_id: 'regulator',
        kind: 'firmware',
        operator: 'equals',
        value: '4.2',
        ...firmware,
      },
    ],
    prerequisites: [
      {
        id: 'control-mode',
        kind: 'configuration',
        target: { kind: 'participant', participant_id: 'controller' },
        key: 'mode',
        operator: 'equals',
        value: 'Armed',
        ...armed,
      },
      { id: 'intermediate', kind: 'intermediate', participant_id: 'relay', ...network },
      {
        id: 'shared-link',
        kind: 'connection',
        participant_ids: ['controller', 'regulator'],
        topology: 'shared_network',
        ...network,
      },
    ],
    evidence: {
      ...claimsFor(sends, armed, firmware, network),
      applicability: catalog.map(({ id, manufacturer, model }) => ({
        scope: 'exact_product',
        ref: id,
        manufacturer,
        model,
      })),
    },
  };
  const review = {
    schema_version: '1.0',
    id: 'review.fixture-fenwick-control',
    candidate_id: 'candidate.fixture-fenwick-control',
    relationship_id: relationship.id,
    reviewer_id: 'reviewer.fictional-relationship',
    reviewed_at: '2026-12-14T12:00:00Z',
    decision: 'approved',
    evidence_acknowledged: true,
    expected_snapshot: canonicalInteractionRelationshipSnapshot(relationship),
    ...claimsFor(sends, armed, firmware, network),
  };
  const root = await mkdtemp(join(dirname(destination), '.fictional-control-'));
  try {
    const outcome = await writeCanonicalInteractionRelationship({
      current: relationship,
      review,
      destinationRoot: root,
      write: true,
      componentReferenceResolver: (id) => catalog.some((record) => record.id === id),
      endpointReferenceResolver: (id, point) =>
        catalog.some(
          (record) =>
            record.id === id && record.interaction_endpoints?.some(({ id }) => id === point),
        ),
    });
    if (outcome.status !== 'written') throw Error(JSON.stringify(outcome.issues));
    const stored = parse(await readFile(outcome.path, 'utf8'));
    if (artifactDigest(stored) !== artifactDigest(outcome.proposal))
      throw Error('The separately approved control record changed across its retained write.');
    const endpoint = (id) => ({ instance_id: 'fitted-' + id, endpoint_id: 'local' });
    const target = (id) => ({ kind: 'interaction_endpoint', endpoint: endpoint(id) });
    const networkId = 'project.installed-fenwick-network';
    const topology = { kind: 'network', network_id: networkId };
    const cases = [
      [
        'qualified action',
        '4.2',
        'Armed',
        true,
        'satisfied',
        'satisfied',
        'required_intermediate_present',
      ],
      [
        'earlier regulator firmware',
        '4.1',
        'Armed',
        true,
        'unknown',
        'unknown',
        'applicability_mismatch',
      ],
      [
        'unknown regulator firmware',
        null,
        'Armed',
        true,
        'unknown',
        'unknown',
        'applicability_unknown',
      ],
      [
        'configured action disarmed',
        '4.2',
        'Disarmed',
        true,
        'not_satisfied',
        'unknown',
        'configuration_not_satisfied',
      ],
      [
        'specified relay missing from the project witness',
        '4.2',
        'Armed',
        false,
        'unknown',
        'unknown',
        'required_intermediate_unknown',
      ],
    ].map(([label, revision, mode, withRelay, expected, expectedControl, expectedReason]) => {
      const reference_system = {
        schema_version: '0.1.0',
        id: 'fixture.fenwick-project',
        name: 'Fictional independently commissioned controls',
        status: 'installed',
        component_instances: editions.map(({ id }, i) => ({
          id: endpoint(id).instance_id,
          component_id: catalog[i].id,
          status: 'installed',
        })),
        interaction_networks: [
          {
            id: networkId,
            participants: editions
              .filter(({ id }) => withRelay || id !== 'relay')
              .map(({ id }) => ({ endpoint: endpoint(id) })),
            intermediate_object_ids: withRelay ? [endpoint('relay').instance_id] : [],
            state: 'connected',
          },
        ],
        interaction_configurations: [
          {
            id: 'project.commissioned-mode',
            target: { endpoint: endpoint('controller') },
            key: 'mode',
            value: mode,
          },
        ],
      };
      const context = {
        qualifiers: revision
          ? [
              {
                target: target('regulator'),
                kind: 'firmware',
                value: revision,
                source_refs: [{ id: 'project.independently-read-firmware' }],
              },
            ]
          : [],
      };
      const evaluated = evaluateInstalledInteraction({
        relationship: stored,
        reference_system,
        catalog,
        context,
        mappings: editions.map(({ id }) => ({ participant_id: id, target: target(id) })),
        selected_topology: topology,
        prerequisite_topology_selections: ['shared-link', 'intermediate'].map(
          (prerequisite_id) => ({ prerequisite_id, topology }),
        ),
      });
      const interpretation = interpretInstalledCommunicationSystem({
        interactions: [{ reviewed_relationship: stored, evaluation: evaluated }],
      });
      const result = evaluateInstalledCommunicationRequirements({
        requirements: [
          {
            id: 'project.require-stop-charge',
            kind: 'control',
            action: 'Stop Charge',
            controller: target('controller'),
            target: target('regulator'),
          },
        ],
        interpretation,
      });
      if (
        evaluated.status !== expected ||
        result.results[0]?.status !== expectedControl ||
        !evaluated.reasons.some(({ code }) => code === expectedReason)
      )
        throw Error(
          'Fictional control decision differs for ' +
            label +
            ' ' +
            JSON.stringify({ evaluated, result }),
        );
      return { label, reference_system, context, evaluated, result };
    });
    return { products, relationship: stored, review, cases, installation_safety: 'not_evaluated' };
  } finally {
    await rm(root, { recursive: true });
  }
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
        const sourceRecord = projectAuthoredComponent(lineage.draft, 'historical');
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
  'Retained publisher source bytes, original job envelopes and full extracted document blocks are excluded.',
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
const checkpointComparison = comparisonCheckpoints.map(([commit, checkpoint]) => ({
  commit,
  candidate_publications: checkpoint.records.filter((row) => row.candidate).length,
  projected_proposals: checkpoint.records.reduce(
    (sum, row) => sum + row.counts.projected_proposals,
    0,
  ),
  consumer_receipts: checkpoint.current_engineering_receipts.length,
  publications: records.map((row) => {
    const earlier = checkpoint.records.find((item) => item.label === row.label);
    if (
      !earlier ||
      artifactDigest(earlier.input.publications) !== artifactDigest(row.input.publications)
    )
      throw Error(`Retained publication bindings changed since ${commit}: ${row.label}`);
    return {
      label: row.label,
      prior_candidate: !!earlier.candidate,
      current_candidate: !!row.candidate,
      prior_counts: earlier.counts,
      current_counts: row.counts,
      current_local_ratings: row.product_facts
        .filter(
          (fact) => fact.semantic_source?.assertion.rule.interpreter === 'publication-ratings.v1',
        )
        .map(({ field, qualified_value, semantic_source }) => ({
          field,
          qualified_value,
          qualified_fact_id: semantic_source.fact.id,
        })),
      holds: row.proposals.flatMap((proposal) => {
        const projection = row.unresolved.find((item) => item.proposal_id === proposal.id);
        if (!projection) return [];
        return [
          {
            proposal_id: proposal.id,
            target: proposal.target,
            layer: proposal.disposition === 'mapped' ? 'candidate_projection' : 'semantic_proposal',
            reason: projection.reason,
            interpretation: proposal.provenance.rationale,
            qualification: proposal.semantic_assertions?.map((item) => ({
              fact_id: item.source_fact_id,
              reasons: item.review_required_reasons,
            })),
          },
        ];
      }),
    };
  }),
}));
const currentCounts = {
  publications: records.length,
  candidate_publications: records.filter((row) => row.candidate).length,
  projected_proposals: records.reduce((sum, row) => sum + row.counts.projected_proposals, 0),
  consumer_receipts: engineeringReceipts.length,
};
const fittedAc = await fictionalFittedAcReceipt();
const fittedTransfer = await fictionalScheduledAcReceipt(fittedAc);
const exactFittedPublications = await replayFittedTestPublications();
const inspection = {
  version: revision,
  authority: 'isolated retained-source replay for human review',
  requirements,
  current_requirement_accounting: currentRequirementAccounting,
  engineering_closure: engineeringClosure,
  production_consumer_and_publication_audit: auditAndCohort.trim(),
  engineering_product_contract_audit: consumerAudit,
  historical_inventory_identities: previousInspection.independent_inventory_identities,
  historical_acquisition_exception:
    previousInspection.products.find((product) => product.historical_manual)?.historical_manual ??
    null,
  historical_engineering_receipts: previousInspection.engineering_consumer_results,
  current_engineering_receipts: engineeringReceipts,
  current_counts: currentCounts,
  checkpoint_comparison: checkpointComparison,
  synthetic_pv_voltage: await fictionalVoltageReceipts(),
  synthetic_battery_operating: await fictionalBatteryReceipt(),
  synthetic_battery_hard_charge: await fictionalHardChargeReceipt(),
  synthetic_communications_dependency: await fictionalDependencyReceipt(),
  synthetic_placement_procurement: await fictionalProcurementReceipt(),
  synthetic_dependent_installation_settings: await fictionalDependentSettingsReceipt(),
  synthetic_dc_switching: await fictionalSwitchingReceipt(),
  synthetic_fitted_ac: fittedAc,
  synthetic_fitted_ac_scheduled_transfer: {
    ...fittedTransfer,
    cases: fittedTransfer.cases.filter(({ activation }) => activation === 'scheduled'),
  },
  synthetic_fitted_ac_automatic_transfer: {
    cases: fittedTransfer.cases.filter(
      ({ activation }) => activation === 'automatic_on_source_loss',
    ),
    installation_safety: fittedTransfer.installation_safety,
  },
  synthetic_fitted_publication_test_receipts: exactFittedPublications,
  synthetic_split_ac_source: await fictionalSplitAcSourceReceipt(fittedTransfer),
  synthetic_published_inverter_coordination: await fictionalInverterCoordinationReceipt(
    fittedAc,
    fittedTransfer,
  ),
  synthetic_scope_bound_protection_curves: await fictionalProtectionCurveReceipt(),
  synthetic_published_tested_combination: await fictionalTestedCombinationPublicationReceipt(),
  synthetic_exclusion_control_states: await fictionalExclusionControlReceipt(),
  synthetic_fitted_termination: await fictionalFittedTerminationReceipt(),
  synthetic_installed_communication: await fictionalInstalledCommunicationReceipt(),
  synthetic_installed_control: await fictionalInstalledControlReceipt(),
  synthetic_installed_meter_schedule: await fictionalMeterScheduleReceipt(),
  historical_pv_envelope_replay: historicalPvReplay,
  historical_preservation: previousInspection.preservation,
  accepted_preservation_checks: await preserveAcceptedInputs(),
  records,
  omissions,
};
const availableExecutions = new Set([
  ...Object.keys(inspection),
  ...exactFittedPublications.map(({ id }) => id),
]);
for (const member of closureMembers)
  for (const [reference] of member.execution_or_boundary.matchAll(
    /\b(?:synthetic_[a-z0-9_]+|ordinary-(?:fitted|functional|product)-[a-z0-9-]+)\b/g,
  ))
    if (!availableExecutions.has(reference))
      throw Error('Missing generated execution evidence for ' + member.id + ': ' + reference);
// Preserve the entire generated value in an uploadable JSON file. The 24-bit
// Brotli window sees repeated fitted passports across scenarios. Ordinary
// reports and the exact requirement ledger are also available before decoding.
const inspectionBytes = Buffer.from(JSON.stringify(inspection));
const packedInspection = brotliCompressSync(inspectionBytes, {
  params: {
    [zlibConstants.BROTLI_PARAM_QUALITY]: 8,
    [zlibConstants.BROTLI_PARAM_LGWIN]: 24,
  },
});
const payloadMetadata = {
  encoding: 'brotli+base64',
  decoded_format: 'utf8-json',
  decoded_bytes: inspectionBytes.length,
  decoded_sha256: hash(inspectionBytes),
  compressed_bytes: packedInspection.length,
  compressed_sha256: hash(packedInspection),
};
const portableInspection = json({
  version: 'engineering-inspection-portable-json.v1',
  current_counts: currentCounts,
  checkpoint_comparison: checkpointComparison,
  requirements,
  current_requirement_accounting: currentRequirementAccounting,
  engineering_closure: engineeringClosure,
  accepted_preservation_checks: inspection.accepted_preservation_checks,
  fitted_test_receipts: exactFittedPublications.map(({ id, bytes, sha256 }) => ({
    id,
    bytes,
    sha256,
  })),
  omissions,
  full_inspection: { ...payloadMetadata, base64: packedInspection.toString('base64') },
});
// A UTF-8 byte upper bound also bounds text-token count. Leave 1,000 bytes
// of headroom below the ChatGPT 2-million-token document upload limit.
if (Buffer.byteLength(portableInspection) > 1_999_000)
  throw Error('Portable JSON exceeds the conservative ChatGPT upload bound');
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
  'The accompanying JSON exposes the current and historical requirement ledgers, counts, comparison and receipt identities. Its lossless full inspection includes the complete candidate assertions, supporting source bindings, comparison rows, unresolved items and retained independent expectations.',
  'It compares the same publication bindings against 4f03127 and 5ab8b8d and records semantic holds separately from candidate projection holds.',
  '',
  '| Checkpoint | Candidate publications | Projected proposals | Current-cohort consumer receipts |',
  '| --- | ---: | ---: | ---: |',
  ...checkpointComparison.map(
    (row) =>
      `| ${row.commit} | ${row.candidate_publications} | ${row.projected_proposals} | ${row.consumer_receipts} |`,
  ),
  `| Current inspection | ${currentCounts.candidate_publications} | ${currentCounts.projected_proposals} | ${currentCounts.consumer_receipts} |`,
  '',
  'The JSON contains fictional source-to-consumer receipts for PV limits, battery thermal and routed hard charge acceptance, accessory dependence, fitted installation and kit allocation, dependent settings and cooling capacity, DC continuity and parallel terminals, connector mating, AC assistance and transfer, timed pass-through and coordinated inverter duty, grounding and source isolation, and installed protection scope and selectivity. The fitted receipts preserve the independent project inputs and engineering decisions.',
  '',
  'Installation safety remains `not_evaluated`. The closure ledger resolves the historical requirements against the current production members and names the remaining evidence and engineering boundaries.',
  '',
  '## Read the full JSON inspection',
  '',
  'The JSON includes a readable index and a Brotli-compressed full inspection. Read it with a tool that can decode Base64 and Brotli, such as Node.js. The following code can run from the folder containing these three files.',
  '',
  '```js',
  "const { readFileSync } = require('node:fs');",
  "const { brotliDecompressSync } = require('node:zlib');",
  "const { createHash } = require('node:crypto');",
  "const { full_inspection } = JSON.parse(readFileSync('CHATGPT_PRODUCT_INSPECTION.json', 'utf8'));",
  "const decoded = brotliDecompressSync(Buffer.from(full_inspection.base64, 'base64'));",
  "const sha256 = 'sha256:' + createHash('sha256').update(decoded).digest('hex');",
  'if (decoded.length !== full_inspection.decoded_bytes || sha256 !== full_inspection.decoded_sha256)',
  "  throw Error('Inspection payload failed integrity check');",
  "const inspection = JSON.parse(decoded.toString('utf8'));",
  'console.log(inspection.current_counts);',
  '```',
  '',
  '## Contract coverage',
  '',
  contractSection,
  '',
  consumerAudit.trim(),
  '',
  '## Omissions',
  '',
  ...omissions.map((item) => '- ' + item),
  '',
].join('\n');
const outputTexts = {
  'CHATGPT_PRODUCT_INSPECTION.md': markdown,
  'CHATGPT_PRODUCT_INSPECTION.json': portableInspection,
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
  engineering_product_contract_audit: {
    file: relative(repository, consumerAuditPath),
    bytes: Buffer.byteLength(consumerAudit),
    sha256: hash(consumerAudit),
  },
  fitted_test_receipts: exactFittedPublications.map(({ id, bytes, sha256 }) => ({
    id,
    bytes,
    sha256,
  })),
  full_inspection: payloadMetadata,
  retained_manifest: {
    file: basename(manifestPath),
    bytes: manifestBytes.length,
    sha256: hash(manifestBytes),
  },
  retained_reference_inputs: [
    [previousInspectionPath, previousInspectionBytes],
    [previousExecutionPath, previousExecutionBytes],
    [previousContractCheckpoint, previousContractBytes],
    [continuationCheckpoint, continuationBytes],
    [acceptedPreservationPath, acceptedPreservationBytes],
    [acceptedSystemCPath, acceptedSystemCBytes],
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
