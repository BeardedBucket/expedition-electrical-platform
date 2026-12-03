// @vitest-environment node

import * as fs from 'node:fs/promises';
import { generateKeyPairSync, sign } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import {
  artifactDigest,
  extractHtmlDocument,
  LocalSnapshotStore,
  verificationFileDigest,
  withCanonicalRecordLock,
  type EvidencePacket,
} from '@expedition/ingestion';
import {
  canonicalEngineeringDigest,
  canonicalLineageDigest,
  canonicalVerificationEventId,
  canonicalVerificationHistoryValid,
  hasCurrentCanonicalVerification,
  LEGACY_VERIFICATION_CONFIRMATION,
} from '@expedition/engineering-core/canonical-verification';
import { generateArchitectures } from '../../engineering-core/src/architecture-generation.js';
import {
  evaluateProductSelection,
  bindProductSelection,
} from '../../engineering-core/src/product-selection.js';
import { evaluateInstalledSystem } from '../../engineering-core/src/engineering-passport.js';
import {
  passportDigest,
  prepareProjectPolicyDecision,
  serializePassportValue,
  verifyProjectPolicyDeployment,
  WHOLE_SYSTEM_EVALUATOR_REVISION,
} from '../../engineering-core/src/engineering-passport.js';
import { createAuthenticatedCatalogDeployment } from '@expedition/engineering-core/authenticated-catalog-deployment';
import {
  assertAuthenticatedCanonicalRecord,
  createOwnerVerificationAuthority,
  ownerVerificationKeyId,
  ownerVerificationSigningBytes,
  prepareOwnerVerificationAuthorization,
  type OwnerVerificationAuthorization,
  type OwnerVerificationEnvelope,
  type OwnerVerificationTrust,
} from '@expedition/engineering-core/owner-verification-authority';
import type { ProjectDefaultPolicy } from '../../engineering-core/src/standards-policy-contract.js';
import { canUseEngineeringPath } from '../../engineering-core/src/evaluation-authority.js';
import { loadComponentLibraryFile } from '../../engineering-core/src/component-library-loader.js';
import { verifySyntheticRecord } from '../../engineering-core/tests/fixtures/verification.js';
import { captureEngineeringProof } from '../../engineering-core/tests/fixtures/engineering-proof.js';
import {
  LegacyContentVerification,
  readLegacyVerificationDeployment,
  type LegacyVerificationDeployment,
} from '../src/legacy-verification.js';
import { LegacyReviewService } from '../src/legacy-review-service.js';
import { createAuthenticatedVerificationPublisher } from '../src/authenticated-verification-publication.js';
import { createLocalVerificationPublisher } from '../src/local-verification-publication.js';
import { createMaintenanceAuthority } from '../src/maintenance-authority.js';
import {
  reserveOwnerReceipt,
  reserveReceipt,
  resolveReceiptPath,
} from '../src/legacy-verification-receipt.js';

vi.mock('node:fs/promises', async (importOriginal) => ({ ...(await importOriginal<typeof fs>()) }));
const actual = await vi.importActual<typeof fs>('node:fs/promises');
const roots: string[] = [];
const id = 'fixture.legacy';
const uri = 'https://example.test/legacy';
const owner = 'Project synthetic owner';
afterEach(async () => {
  vi.restoreAllMocks();
  for (const path of roots.splice(0)) await fs.rm(path, { recursive: true, force: true });
});

async function fixture(
  options: {
    manufacturer?: string;
    model?: string;
    history?: boolean;
    conditional?: boolean;
    historicalContext?: boolean;
    changes?: Record<string, unknown>;
  } = {},
) {
  const root = await fs.realpath(
    await fs.mkdtemp(join(tmpdir(), 'expedition-legacy-verification-')),
  );
  roots.push(root);
  const [canonicalRoot, ledgerRoot, snapshotRoot, assessmentRoot] = [
    'canonical',
    'ledger',
    'snapshots',
    'assessments',
  ].map((name) => join(root, name)) as [string, string, string, string];
  for (const folder of [canonicalRoot, ledgerRoot, snapshotRoot, assessmentRoot])
    await fs.mkdir(folder);
  const manufacturer = options.manufacturer ?? 'Synthetic Publisher';
  const model = options.model ?? 'Model-P12';
  const body = Buffer.from(
    '<main><h1>' +
      manufacturer +
      ' ' +
      model +
      '</h1><p>Nominal battery voltage 12 V. Capacity 100 Ah. ' +
      'Continuous 120 A. Peak 200 A for 60 s. Recommended charge 50 A. ' +
      'Separate configurations: maximum 2 in series or 4 in parallel.</p></main>',
  );
  const digest = verificationFileDigest(body);
  const snapshot = await new LocalSnapshotStore(snapshotRoot).writeSnapshot(body, digest);
  const date = '2026-10-01T00:00:00Z';
  const captured = {
    requested_uri: uri,
    final_uri: uri,
    media_type: 'text/html',
    retrieved_at: date,
    content_hash: digest,
    body: { bytes: body },
  };
  const doc = extractHtmlDocument(captured);
  const cite = (b: (typeof doc.blocks)[number]) => ({
    capture_id: 'manual',
    block_id: b.id ?? b.locator.fragment,
    block_digest: artifactDigest(b),
  });
  const identity = cite(doc.blocks.find((b) => b.text.includes(model))!);
  const rating = cite(doc.blocks.find((b) => b.text.includes('voltage'))!);
  const record: Record<string, unknown> = {
    id,
    manufacturer,
    model,
    category: 'battery',
    product_role: 'battery',
    electrical: { nominal_voltage_v: 12 },
    battery: { nominal_capacity_ah: 100 },
    ports: [{ id: 'battery', domain: 'dc', direction: 'bidirectional', voltage_v: 12 }],
    capabilities: [{ id: 'storage', type: 'energy_storage', port_ids: ['battery'] }],
    manufacturer_revision: null,
    source_refs: [{ id: 'manual', uri, content_hash: digest }],
    ...options.changes,
    verification_status: 'unverified',
  };
  if (options.conditional) {
    const historical_digest = 'sha256:' + 'c'.repeat(64);
    const binding = {
      historical_ref_id: 'historical',
      historical_digest,
      current_ref_id: 'manual',
      current_digest: digest,
      paths: ['/conditional_engineering'],
      reason: 'Synthetic original capture is intentionally missing.',
    };
    record.source_refs = [
      { id: 'historical', uri: 'https://example.test/historical', content_hash: historical_digest },
      ...(record.source_refs as object[]),
    ];
    record.current_source_bindings = [binding];
    record.amendment_history = [
      {
        review_id: 'synthetic.review',
        decision_attribution: { reviewer_id: 'Independent synthetic referee' },
        engineering_correction: { source_bindings: [binding] },
      },
    ];
    record.conditional_engineering = {
      kind: 'battery_bank',
      source_ref_id: 'manual',
      locator: 'Synthetic ratings paragraph',
      model,
      dc_class_v: 12,
      continuous_discharge_a: 120,
      peak_discharge_a: 200,
      peak_duration_s: 60,
      recommended_charge_a: 50,
      max_series: 2,
      max_parallel: 4,
      observations: ['Synthetic separate assembly claims.'],
    };
  }
  if (options.history) {
    const old = verifySyntheticRecord({ ...record, verification_status: 'verified' });
    record.engineering_verification_history = old.engineering_verification_history;
  }
  if (options.historicalContext)
    (record.source_refs as object[]).push({
      id: 'unavailable',
      uri: 'https://example.test/previous',
    });
  const path = join(canonicalRoot, id + '.yaml');
  await fs.writeFile(path, JSON.stringify(record));
  const ledger = new LegacyReviewService(canonicalRoot, ledgerRoot);
  const initial = await ledger.preview(id);
  await ledger.record(id, {
    expected_version: initial.version,
    expected_preview: initial.preview.preview_digest,
    operator_label: owner,
    rationale: 'Independent synthetic current-content reconciliation',
    reviewed_artifact_sha256: [digest],
  });
  const packet: EvidencePacket = {
    version:
      options.conditional || options.historicalContext
        ? 'legacy-verification-evidence.v2'
        : 'legacy-verification-evidence.v1',
    component_id: id,
    content_digest: canonicalEngineeringDigest(record),
    lineage_digest: canonicalLineageDigest(record),
    assessor: 'Synthetic evidence assessor',
    reviewed_at: date,
    origin_search:
      'Synthetic legacy fixture intentionally has no recovered durable original receipt.',
    captures: [
      {
        manufacturer,
        model,
        order_code: null,
        publication_date: null,
        publication_revision: null,
        hardware_revision: null,
        applicability: 'exact_model_publication',
        identity,
        artifact: {
          ...captured,
          body: undefined,
          content_hash: undefined,
          schema_version: '1.0',
          artifact_kind: 'source_capture',
          id: 'manual',
          disposition: 'authoritative',
          content_digest: digest,
          retention_status: 'retained',
          snapshot: {
            kind: 'source_snapshot',
            reference_schema_version: '1.0',
            digest,
            digest_algorithm: 'sha256',
            reference: snapshot.reference,
          },
        },
      } as EvidencePacket['captures'][number],
    ],
    claims: [],
  };
  const add = (pointer: string, value: unknown) => {
    if (value && typeof value === 'object' && Object.keys(value).length)
      for (const [key, child] of Object.entries(value)) add(pointer + '/' + key, child);
    else if (
      (options.conditional || options.historicalContext) &&
      /^\/(source_refs|amendment_history|current_source_bindings)\//.test(pointer)
    )
      packet.claims.push({
        path: pointer,
        value_digest: artifactDigest(value),
        kind: 'historical_audit',
        applicability: 'unconditional_in_publication',
        citations: [],
        qualifications: [],
        rationale: 'Pinned historical artifact metadata.',
      });
    else if (options.conditional && pointer.startsWith('/conditional_engineering/'))
      packet.claims.push({
        path: pointer,
        value_digest: artifactDigest(value),
        kind: typeof value === 'number' ? 'source_stated' : 'human_adjudicated',
        applicability: 'conditional',
        citations: [rating],
        qualifications: ['Publication scope only. Installed premises remain separate.'],
        rationale: 'Synthetic conditional source assessment.',
      });
    else
      packet.claims.push({
        path: pointer,
        value_digest: artifactDigest(value),
        kind:
          value === null
            ? 'explicit_unknown'
            : typeof value === 'number'
              ? 'source_stated'
              : 'human_adjudicated',
        applicability: value === null ? 'explicit_unknown' : 'unconditional_in_publication',
        citations: value === null ? [] : [typeof value === 'number' ? rating : identity],
        qualifications: [],
        rationale: 'Synthetic assessor reviewed exact source context for this assertion.',
      });
  };
  for (const [key, value] of Object.entries(record))
    if (!['verification_status', 'engineering_verification_history'].includes(key))
      add('/' + key, value);
  const configuration = async (
    update?: (p: EvidencePacket) => void,
    enabled = true,
    placement?: Pick<
      LegacyVerificationDeployment,
      'canonicalRoot' | 'ledgerRoot' | 'relocatedCanonicalInputs'
    >,
  ) => {
    const copy = structuredClone(packet);
    update?.(copy);
    const bytes = Buffer.from(JSON.stringify(copy));
    const pin = verificationFileDigest(bytes);
    await fs.writeFile(join(assessmentRoot, pin.slice(7) + '.json'), bytes);
    return {
      canonicalRoot,
      ledgerRoot,
      snapshotRoot,
      assessmentRoot,
      enablePublication: enabled,
      products: { [id]: pin },
      ownerLabel: owner,
      ...placement,
    };
  };
  const service = async (...args: Parameters<typeof configuration>) =>
    new LegacyContentVerification(await configuration(...args));
  return {
    path,
    root,
    record,
    ledger,
    ledgerRoot,
    assessmentRoot,
    snapshotRoot,
    configuration,
    service,
    snapshotPath: join(snapshotRoot, 'sha256', digest.slice(7, 9), digest.slice(7) + '.bin'),
  };
}

it('saves a full diagnostic preview and verifies the persisted bytes without changing the preview', async () => {
  const f = await fixture({ history: true, conditional: true });
  const service = await f.service(undefined, false);
  const preview = await service.preview(id);
  expect(preview.eligible).toBe(true);
  expect(preview.publication_enabled).toBe(false);
  const requested = join(f.root, 'complete-preview.json');
  const receipt = await reserveReceipt(f.root, requested);
  const diagnostic = {
    preview,
    readback: preview,
    // Larger than scrollback; byte verification and deserialization must still
    // cover the entire document, including non-ASCII text and its last field.
    synthetic: { payload: 'électrique '.repeat(100_000), last: 'complete' },
  };
  try {
    const saved = await receipt.save(diagnostic);
    const persisted = await fs.readFile(requested);
    expect(saved).toEqual({ path: requested, digest: verificationFileDigest(persisted) });
    expect(JSON.parse(persisted.toString('utf8'))).toEqual(diagnostic);
    await expect(fs.lstat(requested + '.pending')).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await receipt.dispose();
  }
  expect(await service.preview(id)).toEqual(preview);
});

it('never overwrites an existing receipt, including one that appears after reservation', async () => {
  const f = await fixture();
  const requested = join(f.root, 'unique.json');
  const receipt = await reserveReceipt(f.root, requested);
  try {
    await expect(reserveReceipt(f.root, requested)).rejects.toMatchObject({ code: 'EEXIST' });
    await fs.writeFile(requested, 'original');
    await expect(receipt.save({ attempt: 'collision' })).rejects.toMatchObject({ code: 'EEXIST' });
  } finally {
    await receipt.dispose();
  }
  await expect(reserveReceipt(f.root, requested)).rejects.toThrow('Receipt already exists');
  expect(await fs.readFile(requested, 'utf8')).toBe('original');
  await expect(fs.lstat(requested + '.pending')).rejects.toMatchObject({ code: 'ENOENT' });
});

it('rejects redirected directories, special filenames, paths outside the receipt root, and overlapping stores', async () => {
  const f = await fixture();
  const directory = join(f.root, 'redirected');
  const target = join(f.root, 'original');
  await fs.mkdir(target);
  await fs.symlink(target, directory, process.platform === 'win32' ? 'junction' : 'dir');
  await expect(reserveReceipt(directory, join(directory, 'preview.json'))).rejects.toThrow(
    'linked or redirected',
  );
  for (const path of [
    'relative.json',
    join(target, 'outside.json'),
    join(f.root, 'con.json'),
    join(f.root, 'preview.json:alt.json'),
  ]) {
    expect(() => resolveReceiptPath(f.root, path)).toThrow('absolute JSON filename');
  }
  await expect(reserveOwnerReceipt(f.root, join(f.root, 'preview.json'), [target])).rejects.toThrow(
    'separate from verification storage',
  );
  expect(await fs.readdir(target)).toEqual([]);
});
const intent = (preview_digest: string) => ({
  decision: LEGACY_VERIFICATION_CONFIRMATION,
  preview_digest,
  rationale: 'Synthetic human confirmation in isolated regression test.',
});
const approval = async (service: LegacyContentVerification) => {
  const p = await service.preview(id);
  expect(p.blockers).toEqual([]);
  return intent(p.approval_preview_digest!);
};

async function privateCopy(f: Awaited<ReturnType<typeof fixture>>) {
  const canonicalRoot = join(f.root, 'owner-canonical');
  const ledgerRoot = join(f.root, 'owner-ledger');
  const canonicalPath = join(canonicalRoot, id + '.yaml');
  const ledgerPath = join(ledgerRoot, id + '.json');
  await fs.mkdir(canonicalRoot);
  await fs.mkdir(ledgerRoot);
  await fs.copyFile(f.path, canonicalPath);
  await fs.copyFile(join(f.ledgerRoot, id + '.json'), ledgerPath);
  const { preview, version } = await f.ledger.preview(id);
  const pin = {
    originalCanonicalTarget: preview.physical_target,
    originalReconciliationPreview: preview.preview_digest,
    originalFileDigest: preview.file_digest,
    ledgerDigest: verificationFileDigest(await fs.readFile(ledgerPath)),
    ledgerHead: version,
  };
  return { canonicalRoot, ledgerRoot, canonicalPath, ledgerPath, pin };
}

async function localTransferFixture() {
  const f = await fixture({ history: true, conditional: true });
  const privateCopyState = await privateCopy(f);
  const placement = {
    canonicalRoot: privateCopyState.canonicalRoot,
    ledgerRoot: privateCopyState.ledgerRoot,
    relocatedCanonicalInputs: { [id]: privateCopyState.pin },
  };
  const privateVerifier = await f.service(undefined, true, placement);
  const reviewed = await privateVerifier.preview(id);
  const confirmed = await privateVerifier.publish(id, intent(reviewed.approval_preview_digest!));
  const readback = await (await f.service(undefined, false, placement)).preview(id);
  const receiptRoot = join(f.root, 'receipts');
  await fs.mkdir(receiptRoot);
  const metadata = {
    format: 'legacy-owner-verification-receipt.v1',
    authority: 'diagnostic_only',
    identity: id,
    recorded_at: new Date().toISOString(),
  };
  const confirmPath = join(receiptRoot, 'test-' + id + '-confirm.json');
  const readbackPath = join(receiptRoot, 'test-' + id + '-readback.json');
  await fs.writeFile(
    confirmPath,
    JSON.stringify({
      ...metadata,
      operation: 'confirm',
      confirmation_attempted: true,
      preview: reviewed,
      confirmation: confirmed,
    }),
  );
  await fs.writeFile(
    readbackPath,
    JSON.stringify({
      ...metadata,
      operation: 'readback',
      confirmation_attempted: false,
      preview: readback,
    }),
  );
  const hashFile = async (path: string) => verificationFileDigest(await fs.readFile(path));
  const roots = {
    canonicalRoot: join(f.root, 'canonical'),
    privateCanonicalRoot: privateCopyState.canonicalRoot,
    ledgerRoot: f.ledgerRoot,
    assessmentRoot: f.assessmentRoot,
    snapshotRoot: f.snapshotRoot,
    receiptRoot,
    receiptPrefix: 'test',
    decisionPins: {
      [id]: {
        originalFileDigest: privateCopyState.pin.originalFileDigest,
        privateFileDigest: await hashFile(privateCopyState.canonicalPath),
        eventDigest: passportDigest(confirmed.event),
        confirmationReceiptDigest: await hashFile(confirmPath),
        readbackReceiptDigest: await hashFile(readbackPath),
      },
    },
  };
  const policy = {
    corpusId: 'independent-local-corpus',
    principals: [{ id: 'owner', kind: 'human', auditLabel: 'Application-local owner fixture' }],
    grants: [
      {
        principalId: 'owner',
        role: 'engineering_verifier',
        resource: { kind: 'component', id },
      },
    ],
  } as const;
  return { f, roots, confirmed, reviewed, readback, policy, hashFile, confirmPath, readbackPath };
}

it('transfers an exact prior owner decision using independent local authority without a signature', async () => {
  const s = await localTransferFixture();
  const authority = createMaintenanceAuthority(s.policy);
  const before = await s.hashFile(s.f.path);
  const previewOnly = createLocalVerificationPublisher(
    { ...s.roots, enablePublication: false },
    authority,
    () => 'owner',
  );
  const p = await previewOnly.preview(id);
  const expected = { generation: p.live_generation, preview: p.preview_digest };
  expect(p.authority).toBe('application_local');
  expect(p.proposed_file_digest).toBe(s.roots.decisionPins[id].privateFileDigest);
  await expect(previewOnly.publish(id, expected)).rejects.toThrow('disabled');
  expect(await s.hashFile(s.f.path)).toBe(before);
  const publisher = createLocalVerificationPublisher(
    { ...s.roots, enablePublication: true },
    authority,
    () => 'owner',
  );
  await expect(publisher.preview('fixture.other')).rejects.toThrow('scoped maintenance');
  const applied = await publisher.publish(id, expected);
  expect(applied).toMatchObject({
    status: 'committed',
    authority: 'application_local',
    event_id: s.confirmed.event.id,
  });
  expect(parse(await fs.readFile(s.f.path, 'utf8'))).toEqual(s.readback.record);
  const after = await publisher.preview(id);
  expect(after.already_present).toBe(true);
  await expect(publisher.publish(id, expected)).rejects.toThrow('stale');
  expect(after.event_id).toBe(s.confirmed.event.id);
  expect(await s.hashFile(s.f.path)).toBe(p.proposed_file_digest);
});

it('refuses unauthorized transfer, stale decisions, replaced generations and altered diagnostic receipts', async () => {
  const s = await localTransferFixture();
  const authority = createMaintenanceAuthority(s.policy);
  const disabledPrincipal = createLocalVerificationPublisher(
    { ...s.roots, enablePublication: true },
    authority,
    () => 'caller-label',
  );
  await expect(disabledPrincipal.preview(id)).rejects.toThrow('scoped maintenance');
  const publisher = createLocalVerificationPublisher(
    { ...s.roots, enablePublication: true },
    authority,
    () => 'owner',
  );
  const p = await publisher.preview(id);
  await expect(
    publisher.publish(id, { generation: p.live_generation, preview: 'sha256:' + '0'.repeat(64) }),
  ).rejects.toThrow('stale');
  const file = await fs.readFile(s.f.path);
  const replacement = s.f.path + '.replacement';
  await fs.writeFile(replacement, file);
  await fs.rename(replacement, s.f.path);
  const newPreview = await publisher.preview(id);
  expect(newPreview.live_generation).not.toBe(p.live_generation);
  await expect(
    publisher.publish(id, { generation: p.live_generation, preview: newPreview.preview_digest }),
  ).rejects.toThrow('generation changed');
  await fs.appendFile(s.confirmPath, ' ');
  await expect(publisher.preview(id)).rejects.toThrow('reviewed byte pins');
  expect(await fs.readFile(s.f.path)).toEqual(file);
});

async function authenticatedFixture() {
  const f = await fixture({ history: true, conditional: true });
  const location = await privateCopy(f);
  const placement = {
    canonicalRoot: location.canonicalRoot,
    ledgerRoot: location.ledgerRoot,
    relocatedCanonicalInputs: { [id]: location.pin },
  };
  const configurationFile = join(f.root, 'synthetic-owner-configuration.json');
  const disabled = await f.configuration(undefined, false, placement);
  await fs.writeFile(configurationFile, JSON.stringify(disabled));
  const configured = await readLegacyVerificationDeployment(configurationFile);
  expect(configured.deployment).toEqual(disabled);
  const previewOnly = new LegacyContentVerification(configured.deployment);
  const privatePreview = await previewOnly.preview(id);
  expect(privatePreview.eligible && !privatePreview.publication_enabled).toBe(true);
  const privateIntent = intent(privatePreview.approval_preview_digest!);
  await expect(previewOnly.publish(id, privateIntent)).rejects.toThrow('disabled');
  const enabled = { ...disabled, enablePublication: true };
  await fs.writeFile(configurationFile, JSON.stringify(enabled));
  const privateService = new LegacyContentVerification(
    (await readLegacyVerificationDeployment(configurationFile)).deployment,
  );
  const privateResult = await privateService.publish(id, privateIntent);
  expect(privateResult.status).toBe('committed');
  const record = parse(await fs.readFile(location.canonicalPath, 'utf8'));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const key_id = ownerVerificationKeyId(pem);
  const reviewed =
    privatePreview.reconciliation!.review.reviewed_selection.reviewed_artifact_sha256;
  const authorization = prepareOwnerVerificationAuthorization(f.record, privateResult.event, {
    corpus_id: 'synthetic-corpus',
    publication_scope: 'synthetic-release',
    evaluator_revision: WHOLE_SYSTEM_EVALUATOR_REVISION,
    key_id,
    decision_id: 'synthetic-owner-approval',
    approved_at: new Date().toISOString(),
    reviewed_artifact_sha256: reviewed,
  });
  const signDecision = (decision: OwnerVerificationAuthorization): OwnerVerificationEnvelope => ({
    authorization: decision,
    signature: sign(null, ownerVerificationSigningBytes(decision), privateKey).toString(
      'base64url',
    ),
  });
  const trust: OwnerVerificationTrust = {
    version: 'authenticated-canonical-deployment.v1',
    corpus_id: authorization.corpus_id,
    publication_scope: authorization.publication_scope,
    evaluator_revision: WHOLE_SYSTEM_EVALUATOR_REVISION,
    keys: [{ owner, key_id, public_key_pem: pem }],
    authorized_heads: { [id]: passportDigest(authorization) },
  };
  const authorityFor = (a = authorization) =>
    createOwnerVerificationAuthority({
      ...trust,
      authorized_heads: { [a.component_id]: passportDigest(a) },
    });
  const roots = {
    canonicalRoot: join(f.root, 'canonical'),
    privateCanonicalRoot: location.canonicalRoot,
    ledgerRoot: location.ledgerRoot,
    assessmentRoot: f.assessmentRoot,
    snapshotRoot: f.snapshotRoot,
  };
  return {
    f,
    roots,
    location,
    disabled,
    configurationFile,
    authorization,
    authorityFor,
    signDecision,
    envelope: signDecision(authorization),
    privateResult,
    privatePreview,
    record,
    trust,
    privateKey,
  };
}

const storageGeneration = () =>
  generateArchitectures({
    schema_version: '2.0.0',
    assumptions: [],
    requirements: {
      id: 'fixture.signed-only-selection',
      fixed_house_voltage_v: 12,
      loads: [],
      charging_sources: [],
      storage: { required: true, minimum_nominal_energy_wh: 100 },
    },
  });

it('completes configured private verification, signed guarded publication, and independent Phase 5 and Phase 3 validation', async () => {
  const s = await authenticatedFixture();
  const publish = createAuthenticatedVerificationPublisher(
    { ...s.roots, enablePublication: true },
    s.authorityFor(),
  );
  const disabled = createAuthenticatedVerificationPublisher(
    { ...s.roots, enablePublication: false },
    s.authorityFor(),
  );
  const proposed = await disabled.preview(id, s.envelope);
  await expect(disabled.publish(id, s.envelope, proposed.live_generation)).rejects.toThrow(
    'disabled',
  );
  await expect(publish.publish(id, s.envelope, s.privatePreview.target_generation)).rejects.toThrow(
    'generation changed',
  );
  const original = await fs.readFile(s.f.path);
  const clone = join(s.f.root, 'same-original-bytes.tmp');
  await fs.writeFile(clone, original);
  await fs.rename(clone, s.f.path);
  await expect(publish.publish(id, s.envelope, proposed.live_generation)).rejects.toThrow(
    'generation changed',
  );
  const current = await publish.preview(id, s.envelope);
  const saved = await publish.publish(id, s.envelope, current.live_generation);
  expect(saved.status).toBe('committed');
  const reopened = parse(await fs.readFile(s.f.path, 'utf8'));
  expect(reopened.engineering_verification_history).toHaveLength(2);
  expect(reopened.engineering_verification_history[0]).toEqual(
    (s.f.record.engineering_verification_history as unknown[])[0],
  );
  expect(await publish.publish(id, s.envelope, current.live_generation)).toMatchObject({
    status: 'already_present_authenticated',
    event_id: saved.event_id,
  });
  expect(verificationFileDigest(await fs.readFile(s.location.ledgerPath))).toBe(
    s.location.pin.ledgerDigest,
  );

  // A separately composed consumer derives the key and active head itself.
  const consumer = createAuthenticatedCatalogDeployment(createOwnerVerificationAuthority(s.trust));
  const generation = storageGeneration();
  const input = {
    schema_version: '1.0.0' as const,
    generation,
    candidate_id: generation.candidates[0]!.id,
    corpus: [reopened],
    fixed_existing: [],
    assemblies: [],
  };
  const receipts = { [id]: s.envelope };
  const selection = consumer.evaluateProductSelection(input, receipts);
  const role = selection.roles.find((r) => r.role.function === 'storage')!;
  const candidate = role.candidates.find((r) => r.component_id === id)!;
  const binding = candidate.bindings.find((b) => b.witness.interfaces.dc === 'battery')!;
  const choice = [{ role_id: role.role.id, component_id: id, binding_id: binding.id }];
  const handoff = consumer.bindProductSelection(selection, choice, receipts);
  const result = consumer.evaluateInstalledSystem(handoff.input, handoff.catalog, receipts);
  expect(result.component_bindings[0]?.record.verification_status).toBe('verified');
  expect(result.decisions.some((d) => d.code === 'product_review_required')).toBe(false);
  expect(consumer.replayEngineeringPassport(result, handoff.catalog, receipts).ok).toBe(true);
  expect(consumer.replayEngineeringPassport(result, handoff.catalog, {}).ok).toBe(false);
  expect(() => consumer.bindProductSelection(selection, choice, {})).toThrow();
  expect(consumer.evaluateProductSelection(input, {}).input.corpus[0]?.verification_status).toBe(
    'unverified',
  );
  expect(
    consumer
      .evaluateInstalledSystem(handoff.input, handoff.catalog, {})
      .decisions.some((d) => d.code === 'product_review_required'),
  ).toBe(true);
  expect(() => createAuthenticatedCatalogDeployment(undefined as never)).toThrow(
    'independently provisioned',
  );
  expect(() => createAuthenticatedCatalogDeployment(structuredClone(s.authorityFor()))).toThrow(
    'independently provisioned',
  );

  captureEngineeringProof('authenticated-owner-configured-synthetic', {
    generation: { private: s.privatePreview.target_generation, live: current.live_generation },
    committed: saved,
    isolated_config_parser: true,
    independently_replayed: true,
    authority_not_from_record: true,
    no_fitted_system_certification: result.result.status !== 'satisfied',
    launcher_fixture: {
      id,
      configuration: s.disabled,
      original_yaml_base64: original.toString('base64'),
      ledger_base64: (await fs.readFile(s.location.ledgerPath)).toString('base64'),
      assessment_base64: (
        await fs.readFile(join(s.f.assessmentRoot, s.disabled.products[id]!.slice(7) + '.json'))
      ).toString('base64'),
      snapshot_base64: (await fs.readFile(s.f.snapshotPath)).toString('base64'),
      snapshot_digest: verificationFileDigest(await fs.readFile(s.f.snapshotPath)),
    },
  });
});

it('rejects self-selected keys, substituted claims, scope changes, cross-purpose signatures, fabricated events and rollback', async () => {
  const s = await authenticatedFixture();
  const invalidSignature =
    (s.envelope.signature.startsWith('A') ? 'B' : 'A') + s.envelope.signature.slice(1);
  expect(() =>
    assertAuthenticatedCanonicalRecord(s.authorityFor(), s.record, {
      ...s.envelope,
      signature: invalidSignature,
    }),
  ).toThrow('signature is invalid');
  const foreign = generateKeyPairSync('ed25519');
  const foreignPem = foreign.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const unauthorized = { ...s.authorization, key_id: ownerVerificationKeyId(foreignPem) };
  const injected = {
    authorization: unauthorized,
    signature: sign(null, ownerVerificationSigningBytes(unauthorized), foreign.privateKey).toString(
      'base64url',
    ),
  };
  expect(() =>
    assertAuthenticatedCanonicalRecord(
      s.authorityFor(unauthorized),
      {
        ...s.record,
        public_key_pem: foreignPem,
      },
      injected,
    ),
  ).toThrow('trusted key');
  const bogus = 'sha256:' + '0'.repeat(64);
  for (const patch of [
    { purpose: 'activate_project_policy' },
    { corpus_id: 'different-corpus' },
    { publication_scope: 'another-release' },
    { component_id: 'fixture.other-product' },
    { destination_leaf: 'fixture.other-product.yaml' },
    { content_digest: bogus },
    { lineage_digest: bogus },
    { assessment_digest: bogus },
    { reconciliation_head: bogus },
    { reconciliation_id: 'different-reconciliation' },
    { prior_history_digest: bogus },
  ]) {
    const changed = { ...s.authorization, ...patch } as OwnerVerificationAuthorization;
    expect(() =>
      assertAuthenticatedCanonicalRecord(
        s.authorityFor(changed),
        s.record,
        s.signDecision(changed),
      ),
    ).toThrow();
  }
  const fake = verifySyntheticRecord({ ...s.f.record, verification_status: 'verified' });
  expect(hasCurrentCanonicalVerification(fake)).toBe(true);
  expect(() => assertAuthenticatedCanonicalRecord(s.authorityFor(), fake, s.envelope)).toThrow(
    'structural-only',
  );
  expect(() =>
    assertAuthenticatedCanonicalRecord(
      s.authorityFor(),
      {
        ...s.record,
        model: 'Unrelated engineering modification',
      },
      s.envelope,
    ),
  ).toThrow('current verification');
  const second = await authenticatedFixture();
  const newDecision = {
    ...second.authorization,
    key_id: s.authorization.key_id,
    decision_id: 'synthetic-current-authorized-head',
  };
  const newAuthority = s.authorityFor(newDecision);
  expect(
    assertAuthenticatedCanonicalRecord(newAuthority, second.record, s.signDecision(newDecision)).id,
  ).not.toBe(s.privateResult.event.id);
  expect(() => assertAuthenticatedCanonicalRecord(newAuthority, s.record, s.envelope)).toThrow(
    'current head',
  );

  const installation = { class: 'rv', assessment: 'new', date: '2026-11-25' } as const;
  const draft: ProjectDefaultPolicy = {
    id: 'fixture-signed-policy',
    version: '1',
    installation,
    portability: 'jurisdiction_independent',
    activation: { state: 'draft' },
    scopes: [
      {
        id: 'rv-dc',
        scope: 'branch',
        domain: 'dc',
        rationale: 'Independent synthetic purpose',
        protection_first: {},
      },
    ],
  };
  const policyTrust = {
    deployment_id: 'synthetic',
    installation,
    owner_public_key_pem: s.trust.keys[0]!.public_key_pem,
  };
  const policy = prepareProjectPolicyDecision(draft, policyTrust, {
    owner,
    decision_id: 'synthetic-policy',
  });
  const policySignature = sign(
    null,
    Buffer.from(serializePassportValue(policy.decision)),
    s.privateKey,
  ).toString('base64url');
  expect(
    verifyProjectPolicyDeployment(policyTrust, draft, {
      decision: policy.decision,
      signature: policySignature,
    }).authority,
  ).toBeDefined();
  expect(() =>
    assertAuthenticatedCanonicalRecord(s.authorityFor(), s.record, {
      ...s.envelope,
      signature: policySignature,
    }),
  ).toThrow('signature is invalid');
  expect(() =>
    verifyProjectPolicyDeployment(policyTrust, draft, {
      decision: policy.decision,
      signature: s.envelope.signature,
    }),
  ).toThrow('deployment key');

  const pub = createAuthenticatedVerificationPublisher(
    { ...s.roots, enablePublication: true },
    s.authorityFor(),
  );
  await expect(pub.preview('fixture.other-product', s.envelope)).rejects.toThrow(
    'product or destination',
  );
  const oldPreview = await pub.preview(id, s.envelope);
  const wrongEdition = JSON.stringify({ ...s.f.record, model: 'Concurrent conflicting record' });
  await fs.writeFile(s.f.path, wrongEdition);
  await expect(pub.publish(id, s.envelope, oldPreview.live_generation)).rejects.toThrow(
    /stale or conflicting/i,
  );
  expect(await fs.readFile(s.f.path, 'utf8')).toBe(wrongEdition);
  await fs.writeFile(
    s.configurationFile,
    JSON.stringify({
      ...s.disabled,
      relocatedCanonicalInputs: { [id]: { ...s.location.pin, ledgerDigest: 'invalid' } },
    }),
  );
  await expect(readLegacyVerificationDeployment(s.configurationFile)).rejects.toThrow(
    'Invalid relocated',
  );
});

it('reviews and publishes only in the owner storage using an exact relocated reconciliation', async () => {
  const f = await fixture({ history: true });
  const { canonicalRoot, ledgerRoot, canonicalPath, ledgerPath, pin } = await privateCopy(f);
  const originalBytes = await fs.readFile(f.path);
  const original = await f.service();
  const originalPreview = await original.preview(id);
  const placement = { canonicalRoot, ledgerRoot, relocatedCanonicalInputs: { [id]: pin } };
  const withoutPins = await f.service(undefined, false, { canonicalRoot, ledgerRoot });
  expect((await withoutPins.preview(id)).blockers).toContain(
    'Missing or stale exact current-content reconciliation',
  );
  const previewOnly = await f.service(undefined, false, placement);
  const privatePreview = await previewOnly.preview(id);
  expect(privatePreview.blockers).toEqual([]);
  expect(privatePreview.state.physical_target).toBe(canonicalPath);
  expect(privatePreview.binding?.file_digest).toBe(originalPreview.binding?.file_digest);
  expect(privatePreview.binding?.target_generation).not.toBe(
    originalPreview.binding?.target_generation,
  );
  expect(privatePreview.approval_preview_digest).not.toBe(originalPreview.approval_preview_digest);
  const selected = intent(privatePreview.approval_preview_digest!);
  await expect(previewOnly.publish(id, selected)).rejects.toThrow(/disabled/);
  await expect(original.publish(id, selected)).rejects.toThrow(/stale or blocked/);
  const publisher = await f.service(undefined, true, placement);
  const saved = await publisher.publish(id, selected);
  expect(saved.status).toBe('committed');
  const verified = parse(await fs.readFile(canonicalPath, 'utf8'));
  expect(hasCurrentCanonicalVerification(verified)).toBe(true);
  expect(verified.engineering_verification_history.slice(0, -1)).toEqual(
    f.record.engineering_verification_history,
  );
  expect(await fs.readFile(f.path)).toEqual(originalBytes);
  expect(hasCurrentCanonicalVerification(parse(originalBytes.toString('utf8')))).toBe(false);
  expect(verificationFileDigest(await fs.readFile(ledgerPath))).toBe(pin.ledgerDigest);
});

it('rejects stale copy bytes, missing pins, and a different origin, preview or ledger head', async () => {
  const f = await fixture();
  const { canonicalRoot, ledgerRoot, canonicalPath, ledgerPath, pin } = await privateCopy(f);
  const placement = { canonicalRoot, ledgerRoot };
  const wrongDigest = 'sha256:' + '0'.repeat(64);
  for (const pins of [
    {},
    { [id]: { ...pin, originalCanonicalTarget: join(f.root, 'different', id + '.yaml') } },
    { [id]: { ...pin, originalReconciliationPreview: wrongDigest } },
    { [id]: { ...pin, ledgerHead: wrongDigest } },
  ]) {
    const service = await f.service(undefined, false, {
      ...placement,
      relocatedCanonicalInputs: pins,
    });
    expect((await service.preview(id)).blockers).toContain(
      'Private copy does not match the owner-pinned canonical reconciliation',
    );
  }
  const service = await f.service(undefined, false, {
    ...placement,
    relocatedCanonicalInputs: { [id]: pin },
  });
  const original = await fs.readFile(canonicalPath);
  await fs.appendFile(canonicalPath, '\n');
  expect((await service.preview(id)).blockers).toContain(
    'Private copy does not match the owner-pinned canonical reconciliation',
  );
  await fs.writeFile(canonicalPath, original);
  await fs.appendFile(ledgerPath, '\n');
  const preview = await service.preview(id);
  expect(preview.eligible).toBe(false);
  expect(preview.blockers).toContain('Private ledger bytes differ from the owner-pinned copy');
});

it.each(['Synthetic Publisher', 'Independent Synthetic Manufacturer'])(
  'publishes a complete exact approval on Windows filesystem for %s and replays once',
  async (manufacturer) => {
    const f = await fixture({ manufacturer });
    const service = await f.service();
    const selected = await approval(service);
    const result = await service.publish(id, selected);
    const written = parse(await fs.readFile(f.path, 'utf8'));
    expect(result.status).toBe('committed');
    expect(result.event.origin.approval.preview_digest).toBe(selected.preview_digest);
    expect(hasCurrentCanonicalVerification(written)).toBe(true);
    expect(await service.publish(id, selected)).toEqual({ ...result, status: 'already_committed' });
    expect(parse(await fs.readFile(f.path, 'utf8')).engineering_verification_history).toHaveLength(
      1,
    );
    const loaded = await loadComponentLibraryFile(f.path);
    expect(loaded.ok && loaded.value.verification_status).toBe('verified');
    const generation = generateArchitectures({
      schema_version: '2.0.0',
      assumptions: [],
      requirements: {
        id: 'fixture.legacy-verification',
        fixed_house_voltage_v: 12,
        loads: [],
        charging_sources: [],
        storage: { required: true, minimum_nominal_energy_wh: 100 },
      },
    });
    const selection = evaluateProductSelection({
      schema_version: '1.0.0',
      generation,
      candidate_id: generation.candidates[0]!.id,
      corpus: [written],
      fixed_existing: [],
      assemblies: [],
    });
    expect(canUseEngineeringPath(written, 'electrical.nominal_voltage_v')).toBe(true);
    const storage = selection.roles.find((r) => r.role.function === 'storage')!;
    const candidate = storage.candidates.find((c) => c.component_id === id)!;
    const binding = candidate.bindings.find((b) => b.witness.interfaces.dc === 'battery')!;
    expect(binding).toBeDefined();
    const handoff = bindProductSelection(selection, [
      { role_id: storage.role.id, component_id: id, binding_id: binding.id },
    ]);
    const installed = evaluateInstalledSystem(handoff.input, handoff.catalog);
    expect(installed.component_bindings.some((b) => b.component_id === id)).toBe(true);
    expect(installed.result.status).toBe('unresolved');
    captureEngineeringProof('legacy-v2-' + manufacturer.toLowerCase().replaceAll(' ', '-'), {
      selected,
      outcome: result,
      stored_file_digest: verificationFileDigest(await fs.readFile(f.path)),
      replay_current: hasCurrentCanonicalVerification(written),
      phase4: generation,
      phase5: selection,
      phase3: installed,
    });
    expect(() =>
      evaluateProductSelection({ ...selection.input, corpus: [{ ...written, model: 'Changed' }] }),
    ).toThrow(/stale|invalid/i);
  },
);

it('preserves historical v1, adds a valid v2 to a mixed chain and rejects spoofed variants', async () => {
  const f = await fixture({ history: true });
  const service = await f.service();
  expect(canonicalVerificationHistoryValid(f.record)).toBe(true);
  await service.publish(id, await approval(service));
  const written = parse(await fs.readFile(f.path, 'utf8'));
  expect(written.engineering_verification_history[0]).toEqual(
    (f.record.engineering_verification_history as unknown[])[0],
  );
  expect(canonicalVerificationHistoryValid(written)).toBe(true);
  for (const mutate of [
    (r: typeof written) => {
      r.engineering_verification_history[1].promotion_binding = { job_id: 'fabricated' };
    },
    (r: typeof written) => {
      r.engineering_verification_history[1].origin.approval.rationale = 'Changed';
    },
    (r: typeof written) => {
      r.engineering_verification_history[1].policy_version = 'unknown';
    },
    (r: typeof written) => {
      delete r.engineering_verification_history[0].promotion_binding;
    },
    (r: typeof written) => {
      r.engineering_verification_history[1].previous_event_digest = 'sha256:' + 'a'.repeat(64);
    },
  ]) {
    const tampered = structuredClone(written);
    mutate(tampered);
    const { id: ignored, ...body } = tampered.engineering_verification_history[1];
    expect(ignored).toBeTruthy();
    tampered.engineering_verification_history[1].id = canonicalVerificationEventId(body);
    expect(canonicalVerificationHistoryValid(tampered)).toBe(false);
  }
});

it.each([
  [
    'wrong model',
    (p: EvidencePacket) => {
      p.captures[0]!.model = 'Sibling';
    },
  ],
  [
    'changed lineage',
    (p: EvidencePacket) => {
      p.lineage_digest = 'sha256:' + 'f'.repeat(64);
    },
  ],
  [
    'missing claim',
    (p: EvidencePacket) => {
      p.claims.pop();
    },
  ],
  [
    'dropped condition',
    (p: EvidencePacket) => {
      p.claims.find((c) => c.path.includes('voltage'))!.qualifications = [
        'Only with a source-qualified cable',
      ];
    },
  ],
  [
    'contradictory evidence',
    (p: EvidencePacket) => {
      p.claims[0]!.applicability = 'conflicting';
    },
  ],
  [
    'wrong hardware',
    (p: EvidencePacket) => {
      p.captures[0]!.hardware_revision = 'Sibling';
    },
  ],
] as const)('holds %s through the enforced production evidence adapter', async (kind, change) => {
  const f = await fixture(
    kind === 'wrong hardware' ? { changes: { manufacturer_revision: 'RevA' } } : {},
  );
  const service = await f.service(change);
  const p = await service.preview(id);
  expect(p.eligible).toBe(false);
  expect(p.blockers.length).toBeGreaterThan(0);
  expect(await fs.readFile(f.path, 'utf8')).toBe(JSON.stringify(f.record));
});

it.each(['missing', 'wrong digest'] as const)('holds %s retained bytes', async (kind) => {
  const f = await fixture();
  const service = await f.service();
  if (kind === 'missing') await fs.unlink(f.snapshotPath);
  else await fs.writeFile(f.snapshotPath, 'substitution');
  expect((await service.preview(id)).blockers.join(' ')).toMatch(/Retained manufacturer bytes/);
});

it('retains an unavailable exact historical ref while requiring independent replacement for its dependent claims', async () => {
  const f = await fixture({ historicalContext: true, conditional: true });
  expect((await (await f.service()).preview(id)).eligible).toBe(false);
  const disposition: NonNullable<EvidencePacket['historical_context_dispositions']>[number] = {
    ref_id: 'unavailable',
    uri: 'https://example.test/previous',
    historical_digest: null,
    disposition: 'unavailable',
    rationale:
      'The older publication has no bound bytes; the present voltage is independently replayable.',
    dependent_claim_paths: ['/electrical/nominal_voltage_v'],
  };
  const assess = (change: Partial<typeof disposition> = {}) =>
    f.service((packet) => {
      packet.historical_context_dispositions = [{ ...disposition, ...change }];
    }, false);
  expect((await (await assess()).preview(id)).blockers).toEqual([]);
  expect(
    (await (await assess({ historical_digest: 'sha256:' + '1'.repeat(64) })).preview(id)).eligible,
  ).toBe(false);
  expect(
    (await (await assess({ dependent_claim_paths: ['/manufacturer_revision'] })).preview(id))
      .eligible,
  ).toBe(false);
  const wrongValue = await f.service((p) => {
    p.historical_context_dispositions = [disposition];
    p.claims.find((c) => c.path === '/electrical/nominal_voltage_v')!.citations = [];
  }, false);
  expect((await wrongValue.preview(id)).blockers.join(' ')).toMatch(/replacement claim evidence/);
  expect(await fs.readFile(f.path, 'utf8')).toBe(JSON.stringify(f.record));
});

it.each([{ electrical: { nominal_voltage_v: 120 } }, { future_unsupported_field: 12 }])(
  'holds unsupported values and unknown future fields',
  async (changes) => {
    const f = await fixture({ changes });
    expect((await (await f.service()).preview(id)).eligible).toBe(false);
  },
);

it('requires an explicit closed approval and disabled deployments cannot publish', async () => {
  const f = await fixture();
  const service = await f.service();
  const selected = await approval(service);
  for (const bad of [
    { operator_label: owner },
    { ...selected, rationale: '' },
    { ...selected, source_override: 'payload' },
  ])
    await expect(service.publish(id, bad as never)).rejects.toThrow(/approval/);
  await expect((await f.service(undefined, false)).publish(id, selected)).rejects.toThrow(
    'disabled',
  );
  await expect(service.preview('../outside')).rejects.toThrow('allowlist');
  expect(await fs.readFile(f.path, 'utf8')).toBe(JSON.stringify(f.record));
  captureEngineeringProof('legacy-v2-rejected-intents', {
    rejected: [
      'attribution only',
      'empty rationale',
      'evidence supplied by caller',
      'disabled publication',
      'path escape',
    ],
    canonical_unchanged: true,
  });
});

it('detects byte-identical replacement and stale reconciliation across actual disk changes', async () => {
  const f = await fixture();
  const service = await f.service();
  const selected = await approval(service);
  await fs.writeFile(f.path + '.replacement', JSON.stringify(f.record));
  await fs.rename(f.path + '.replacement', f.path);
  expect((await service.preview(id)).eligible).toBe(true);
  await expect(service.publish(id, selected)).rejects.toThrow('stale');
  await fs.writeFile(f.path, JSON.stringify(f.record) + '\n');
  expect((await service.preview(id)).blockers.join(' ')).toMatch(/stale exact/);
});

it('rejects hard links and reparse-point directory redirects on disk', async () => {
  const f = await fixture();
  const service = await f.service();
  await fs.link(f.path, join(f.root, 'duplicate'));
  await expect(service.preview(id)).rejects.toThrow('one regular');
  await fs.unlink(join(f.root, 'duplicate'));
  const orig = join(f.root, 'canonical');
  await fs.rename(orig, join(f.root, 'redirect'));
  await fs.symlink(join(f.root, 'redirect'), orig, 'junction');
  await expect(service.preview(id)).rejects.toThrow('linked or redirected');
  await fs.unlink(orig).catch(async () => fs.rmdir(orig));
});

it('rejects changed reconciliation and competing lock holders without publication', async () => {
  const f = await fixture();
  const service = await f.service();
  const selected = await approval(service);
  await withCanonicalRecordLock(f.path, async () => {
    await expect(service.publish(id, selected)).rejects.toThrow(/exist/i);
  });
  await f.ledger.withVerificationLease(id, async () => {
    await expect(service.publish(id, selected)).rejects.toThrow(/exist/i);
  });
  const p = await f.ledger.preview(id);
  await f.ledger.record(id, {
    expected_version: p.version,
    expected_preview: p.preview.preview_digest,
    operator_label: owner,
    rationale: 'Different current reconciliation',
    reviewed_artifact_sha256: p.events[0]!.review.reviewed_selection.reviewed_artifact_sha256,
  });
  await expect(service.publish(id, selected)).rejects.toThrow('stale');
});

it('leaves canonical intact after interrupted temporary work and ignores abandoned temps', async () => {
  const f = await fixture();
  const service = await f.service();
  const selected = await approval(service);
  await fs.writeFile(f.path + '.abandoned.tmp', 'incomplete orphan');
  const spy = vi
    .spyOn(fs, 'open')
    .mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      if (String(args[0]).endsWith('.tmp') && args[1] === 'wx')
        throw Error('Interrupted temp creation');
      return actual.open(...args);
    });
  await expect(service.publish(id, selected)).rejects.toThrow('Interrupted');
  expect(await fs.readFile(f.path, 'utf8')).toBe(JSON.stringify(f.record));
  spy.mockRestore();
  expect((await service.publish(id, selected)).status).toBe('committed');
  expect(await fs.readFile(f.path + '.abandoned.tmp', 'utf8')).toBe('incomplete orphan');
});

it('recovers a lost acknowledgement after a real rename and never appends a second event', async () => {
  const f = await fixture();
  const service = await f.service();
  const selected = await approval(service);
  vi.spyOn(fs, 'rename').mockImplementationOnce(async (from, to) => {
    await actual.rename(from, to);
    throw Error('response lost');
  });
  expect((await service.publish(id, selected)).status).toBe('already_committed');
  expect((await service.publish(id, selected)).status).toBe('already_committed');
  expect(parse(await fs.readFile(f.path, 'utf8')).engineering_verification_history).toHaveLength(1);
});

it('distinguishes cleanup failure after publication from failure before publication', async () => {
  const f = await fixture();
  const service = await f.service();
  const selected = await approval(service);
  vi.spyOn(fs, 'unlink').mockImplementation(async (path) => {
    if (String(path).endsWith('.lock')) throw Error('Interrupted lease release');
    await actual.unlink(path);
  });
  const result = await service.publish(id, selected);
  expect(result.status).toBe('already_committed');
  const record = parse(await fs.readFile(f.path, 'utf8'));
  expect(hasCurrentCanonicalVerification(record)).toBe(true);
  expect(record.engineering_verification_history).toHaveLength(1);
});

it('rejects invalid prior history and a change immediately before publication', async () => {
  const f = await fixture();
  const service = await f.service();
  const selected = await approval(service);
  const spy = vi
    .spyOn(fs, 'open')
    .mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      if (String(args[0]).endsWith('.tmp') && args[1] === 'wx') {
        await actual.writeFile(f.path, JSON.stringify(f.record) + '\n');
      }
      return actual.open(...args);
    });
  await expect(service.publish(id, selected)).rejects.toThrow(/before publication/);
  spy.mockRestore();
  await fs.writeFile(f.path, JSON.stringify({ ...f.record, engineering_verification_history: [] }));
  await expect(service.preview(id)).rejects.toThrow(/schema|history/i);
});

it('serializes competing confirmations into one canonical event', async () => {
  const f = await fixture();
  const service = await f.service();
  const selected = await approval(service);
  const attempts = await Promise.allSettled([
    service.publish(id, selected),
    service.publish(id, selected),
  ]);
  expect(attempts.some((x) => x.status === 'fulfilled' && x.value.status === 'committed')).toBe(
    true,
  );
  expect(parse(await fs.readFile(f.path, 'utf8')).engineering_verification_history).toHaveLength(1);
});

it('replays a conditional publication and historical rebind without a fitted installation', async () => {
  const f = await fixture({ conditional: true });
  const service = await f.service(undefined, false);
  const ready = await service.preview(id);
  expect(ready.blockers).toEqual([]);
  expect(ready.eligible).toBe(true);
  expect(ready.publication_enabled).toBe(false);
  expect(ready.evidence?.assessment.version).toBe('legacy-verification-evidence.v2');
  const wrong = await f.service((p) => {
    const row = p.claims.find((c) => c.path === '/conditional_engineering/peak_discharge_a')!;
    row.citations = [];
  }, false);
  expect((await wrong.preview(id)).blockers[0]).toContain(
    'binding is missing claim-level evidence',
  );
  const mislabeled = await f.service((p) => {
    const row = p.claims.find((c) => c.path === '/conditional_engineering/peak_discharge_a')!;
    row.kind = 'historical_audit';
  }, false);
  expect((await mislabeled.preview(id)).blockers[0]).toContain(
    'Historical audit coverage cannot establish',
  );
});
