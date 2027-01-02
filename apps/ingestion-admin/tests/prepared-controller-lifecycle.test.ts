import {
  compareOperatingRequests,
  freezeOperatingRequest,
} from '../../../packages/ingestion-runtime/src/operating-comparison.js';
import {
  visualManual,
  visualNominations,
} from '../../../packages/ingestion/tests/fixtures/visual-publication.js';
import type { VisualPage, VisualDecision } from '@expedition/ingestion';
import {
  recordProof,
  verifyObservations,
  type Observation,
} from '../../../scripts/architecture-proof.js';
import { proposeElectricalDesign } from '@expedition/engineering-core/recommendation';
import { fictionalDistribution } from '../../../packages/ingestion/tests/fixtures/distribution-review.js';
// @vitest-environment node
import { listenForOperatorTest } from './fetchable-loopback.js';
import { stringify } from 'yaml';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'vitest';
import {
  LocalSnapshotStore,
  previewPreparedDesign,
  productReviewPlan,
  reconciledEngineeringEvidence,
  documentReplay,
  expectedPublications,
  artifactDigest as docKey,
  type DiscoveryPacket,
  prepareInterpretationContract,
  bindInterpretationReply,
  prepareInterpretationRequest,
  type LocalInterpretation,
  artifactReference,
  reviewPackageSnapshot,
  type AuthoredAdmissionRequest,
} from '@expedition/ingestion';
import {
  createMaintenanceAuthority,
  FileIngestionJobStore,
  IngestionJobService,
  currentEngineeringRecord,
} from '@expedition/ingestion-runtime';
import {
  validateComponentLibraryRecord,
  type ComponentLibraryRecord,
} from '@expedition/engineering-core';
import { generateArchitectures } from '@expedition/engineering-core/architecture-generation';
import {
  bindProductSelection,
  evaluateProductSelection,
} from '@expedition/engineering-core/product-selection';
import {
  evaluateInstalledSystem,
  functionalCheckStatus,
  type FunctionalEngineeringContext,
} from '@expedition/engineering-core/engineering-passport';
import { captureEngineeringProof } from '../../../packages/engineering-core/tests/fixtures/engineering-proof.js';
import { syntheticFunctionalProduct } from '../../../packages/engineering-core/tests/fixtures/operational-products.js';
import { verifySyntheticRecord } from '../../../packages/engineering-core/tests/fixtures/verification.js';
import { controllerLayoutPdf } from '../../../packages/ingestion/tests/fixtures/controller-layout-pdf.js';
import type { jobDetail } from '../server/operator-views.js';
import { controllerPublications, type Competition } from './controller-publications.js';

// Ordinary tests can run before the server build. The final-build receipt
// requires the emitted module itself. A missing build must fail, never fall
// back to source. Use the package exports for runtime and engineering in both.
const built = process.env.EEP_TEST_BUILT_OPERATOR === '1';
const moduleFile = built ? 'dist/server/api.js' : 'server/api.ts';
const operatorURL = new URL('../' + moduleFile, import.meta.url);
const moduleBytes = await readFile(operatorURL);
const { createOperatorApi }: typeof import('../server/api.js') = built
  ? await import(/* @vite-ignore */ '../' + moduleFile)
  : await import('../server/api.js');
const execution = {
  mode: built ? 'built_operator' : 'source_operator',
  file: 'apps/ingestion-admin/' + moduleFile,
  bytes: moduleBytes.length,
  sha256: createHash('sha256').update(moduleBytes).digest('hex'),
};

type Detail = ReturnType<typeof jobDetail>;
type Preview = Awaited<ReturnType<IngestionJobService['previewAuthoredProductAdmission']>>;
type Verification = Awaited<ReturnType<IngestionJobService['engineeringVerificationPreview']>>;
const roles = [
  'source_reviewer',
  'product_reviewer',
  'corpus_maintainer',
  'engineering_verifier',
] as const;
type Actor = (typeof roles)[number];
const label = (id: Actor) => 'Fictional test ' + id;
function component(raw: unknown) {
  const parsed = validateComponentLibraryRecord(raw);
  if (!parsed.ok) throw Error(parsed.errors.join(', '));
  return parsed.value;
}
const input = 'charge_controller.input',
  battery = 'charge_controller.battery',
  load = 'charge_controller.load';

// Each control starts from the same fictional publication in a different store.
// Withdrawal supersedes one review before approval. It never edits a verified record.
async function runOperator(
  scope:
    | 'visual'
    | 'withdraw-visual'
    | 'restore-visual'
    | 'document'
    | 'withdraw-document'
    | 'restore-document'
    | 'passage'
    | 'withdraw-passage'
    | 'restore-passage'
    | 'logical'
    | 'partial'
    | 'expanded'
    | 'withdraw'
    | 'sides'
    | 'without-input',
  firstAcquisition = false,
  native = false,
  single = false,
  competition?: Competition,
  challenge?: { stage: 'approval' | 'admission' | 'current'; classes: string; other: boolean },
) {
  const root = await mkdtemp(join(tmpdir(), 'controller-operator-'));
  const canonical = join(root, 'canonical');
  const sides = scope === 'sides' || scope === 'without-input';
  const visual = scope.endsWith('visual');
  const whole = scope.endsWith('document') || visual;
  const nominate = scope.endsWith('passage') || whole;
  const printed = 'CONT-412 DC output rated charge power = 975 W; nominal battery 48 V';
  let publications = competition && controllerPublications(competition);
  const source =
    publications?.find((x) => x.requested_uri.endsWith('/controller.pdf')) ??
    (visual
      ? visualManual()
      : controllerLayoutPdf(
          sides ? 'charger-sides' : 'equal-outputs',
          whole
            ? { extra: printed }
            : nominate
              ? { extra: 'CONT-412 Ambient operating temperature: -12 degC to +44 degC' }
              : firstAcquisition
                ? { withoutImprint: true }
                : {},
        ));
  const profilePath = join(root, 'data/ingestion/manufacturer-acquisition-profiles');
  const profileFile = join(profilePath, 'distribution.json');
  const setProfile = async (status: string) =>
    writeFile(
      profileFile,
      JSON.stringify(
        fictionalDistribution({
          schema_version: '1.2',
          id: 'fixture.mandate',
          manufacturer: 'Project Fixture, Inc.',
          publisher: 'Project Fixture, Inc.',
          profile_status: status as 'reviewed' | 'proposed',
          official_domains: [new URL(source.final_uri).hostname],
          strategies: [],
          provenance: {
            source_artifact: 'Independent fictional distribution review',
            observed_source_content_hash: 'sha256:' + '4'.repeat(64),
          },
        }),
      ),
    );
  async function firstService() {
    await mkdir(profilePath, { recursive: true });
    await setProfile('reviewed');
    const {
      operatorConfiguration,
      createProductionOperatorService,
    }: typeof import('../server/runtime.js') = built
      ? await import(/* @vite-ignore */ '../' + 'dist/server/runtime.js')
      : await import('../server/runtime.js');
    return (
      await createProductionOperatorService(
        operatorConfiguration({
          INGESTION_VERIFICATION_POLICY: 'independent-person',
          INGESTION_REPOSITORY_ROOT: root,
          INGESTION_SNAPSHOT_ROOT: join(root, 'snapshots'),
          INGESTION_CANONICAL_ROOT: canonical,
          INGESTION_JOB_ROOT: join(root, 'jobs'),
          INGESTION_BATCH_ROOT: join(root, 'batches'),
        }),
        {
          async capture() {
            return { status: 'success', source, issues: [] };
          },
        },
      )
    ).jobService;
  }
  function isolatedService() {
    return new IngestionJobService({
      ...(single ? {} : { verificationPolicy: 'independent-person' as const }),
      store: new FileIngestionJobStore(join(root, 'jobs')),
      preparationRequest: () => ({
        adapter: {
          async capture({ uri }) {
            const captured = publications
              ? publications.find((x) => x.requested_uri === uri)
              : source;
            if (challenge && !captured && uri.endsWith('/q2.pdf'))
              return {
                status: 'failed',
                issues: [{ code: 'network_error', message: 'Offline fictional bulletin' }],
              };
            assert(captured, 'Unknown fictional publication requested');
            return { status: 'success', source: captured, issues: [] };
          },
        },
        policy: {
          max_captured_candidates: challenge ? 6 : publications ? publications.length : 0,
          retention_status: 'retained',
          snapshot_store: new LocalSnapshotStore(join(root, 'snapshots')),
        },
      }),
    });
  }
  const service = firstAcquisition ? await firstService() : isolatedService();
  let actor: Actor = 'source_reviewer';
  const authority = createMaintenanceAuthority({
    corpusId: 'fictional-controller-test',
    principals: single
      ? [{ id: 'source_reviewer', kind: 'human', auditLabel: label('source_reviewer') }]
      : roles.map((id) => ({ id, kind: 'human', auditLabel: label(id) })),
    grants: single
      ? roles
          .filter((r) => r !== 'engineering_verifier')
          .map((role) => ({ principalId: 'source_reviewer', role, resource: { kind: 'job' } }))
      : roles.map((role) => ({ principalId: role, role, resource: { kind: 'job' } })),
  });
  const server = createOperatorApi(service, undefined, undefined, canonical, undefined, {
    authority,
    resolvePrincipal: () => actor,
  });
  try {
    await mkdir(canonical);
    const job = await service.createJob({
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fictional.controller',
      manufacturer: 'Project Fixture, Inc.',
      product_model: sides ? 'DD-130-A' : 'CONT-412',
      ...(sides ? { manufacturer_part_number: 'DD-130' } : {}),
      official_product_uri: (publications?.[0] ?? source).requested_uri,
    });
    const prepared = (await service.prepareJob(job.id)).preparation;
    assert(prepared?.status === 'review_ready');
    if (firstAcquisition) {
      assert.equal(prepared.bridge.publications?.[0]?.distribution, 'reviewed_profile');
      assert.equal(prepared.bridge.publications?.[0]?.issuer, undefined);
    }
    let replayProof;
    if (visual) {
      const { version } = await new FileIngestionJobStore(join(root, 'jobs')).loadVersioned(job.id);
      const plan = expectedPublications(prepared)[0]!;
      const rows = visualNominations(plan.binding.source);
      const raw = prepared.document_extractions[0]!;
      assert(
        !raw.blocks.some(
          (b) => b.locator.page! > 1 && b.kind !== 'structured' && b.content?.trim(),
        ),
      );
      assert(!JSON.stringify(raw).includes('960 W'));
      const packet = documentReplay(prepared, [
        {
          id: plan.sections[0]!.id,
          revision: 0,
          previous: null,
          coverage: 'complete',
          omissions: [],
          findings: rows,
        },
      ]);
      await service.stagePassageReplay(job.id, version, packet);
      assert(!productReviewPlan(prepared, { replay: packet }).interpretation?.incremental.length);
      await assert.rejects(
        service.stagePassageReplay(job.id, version, { ...packet, visual_reviews: [] }),
      );
    } else if (whole) {
      const store = new FileIngestionJobStore(join(root, 'jobs'));
      const before = await store.loadVersioned(job.id);
      const automatic = productReviewPlan(prepared);
      assert(!automatic.groups.flatMap((g) => g.ratings).some((r) => r.value === 975));
      const plan = expectedPublications(prepared)[0]!,
        section = plan.sections[0]!;
      const location = plan.lines.find((l) => l.text === printed)!.path!;
      const empty: DiscoveryPacket = {
        id: section.id,
        coverage: 'incomplete',
        omissions: ['review remaining pages'],
        findings: [],
        revision: 0,
        previous: null,
      };
      const complete: DiscoveryPacket = {
        id: section.id,
        coverage: 'complete',
        omissions: [],
        revision: 1,
        previous: docKey(empty),
        findings: [
          {
            subject: 'CONT-412',
            concept: 'charge_power_limit',
            literal: '975 W',
            unit: 'W',
            conditions: ['nominal battery 48 V'],
            kind: 'assertion',
            citations: [{ location, quote: printed }],
          },
        ],
      };
      const offer = (packets: DiscoveryPacket[]) =>
        productReviewPlan(prepared, { replay: documentReplay(prepared, packets) }).interpretation!;
      const report = offer([empty, complete]);
      assert.equal(report.incremental.length, 1, JSON.stringify(report));
      assert.deepEqual(offer([complete, empty, complete]).incremental, report.incremental);
      for (const edit of [
        { unit: 'V' },
        { subject: 'CONT-413' },
        { conditions: [] },
        { literal: '976 W' },
        { kind: 'conflict' as const },
      ])
        assert.equal(
          offer([empty, { ...complete, findings: [{ ...complete.findings[0]!, ...edit }] }])
            .incremental.length,
          0,
        );
      const late = {
        ...complete,
        previous: docKey(complete),
        revision: 2,
        findings: [{ ...complete.findings[0]!, kind: 'restriction' as const }],
      };
      assert.equal(offer([empty, complete, late]).incremental.length, 0);
      const prior = documentReplay(prepared, [empty]);
      await service.stagePassageReplay(job.id, before.version, prior);
      const mid = await store.loadVersioned(job.id);
      const packet = documentReplay(prepared, [empty, complete]);
      await assert.rejects(service.stagePassageReplay(job.id, before.version, packet));
      await service.stagePassageReplay(job.id, mid.version, packet);
      const reopened = await store.loadVersioned(job.id);
      assert.deepEqual(reopened.job.passage_replays!.at(-1)!.packet, packet);
      assert.deepEqual(
        productReviewPlan(reopened.job.preparation!, { replay: packet }).interpretation,
        report,
      );
      const provisional = (discovery: boolean, watts: number) => {
        const preview = previewPreparedDesign(
          prepared,
          [],
          discovery ? { replay: packet } : undefined,
        );
        const record = preview.alternatives[0]?.record;
        assert(record);
        assert.equal(record.verification_status, 'unverified');
        return proposeElectricalDesign({
          design: {
            schema_version: '2.0.0',
            assumptions: [],
            requirements: {
              id: 'fixture.early',
              fixed_house_voltage_v: 48,
              loads: [],
              storage: { required: true },
              charging_sources: [
                {
                  id: 'sun',
                  kind: 'solar',
                  domain: { kind: 'pv_dc', nominal_voltage_v: 40 },
                  required_output_power_w: watts,
                },
              ],
            },
          },
          equipment: [{ id: 'regulator', record }],
          fixed: { solar_charge_control: 'regulator' },
          operations: {
            regulator: {
              mode: 'charging',
              direction: 'forward',
              conditions: [],
              battery_nominal_voltage_v: 48,
              output_power_w: watts,
              current_a: 30,
              required_rating_checks: ['rated_charging_power'],
            },
          },
        }).alternatives[0]!;
      };
      const proposals = [provisional(false, 975), provisional(true, 975), provisional(true, 976)];
      const readings = proposals.map(
        (a) => a.checks.find((x) => x.id === 'solar_charge_control.rated_charging_power')?.truth,
      );
      assert.deepEqual(
        readings,
        ['UNKNOWN', 'YES', 'NO'],
        JSON.stringify([readings, proposals[1]?.holds, proposals[1]?.checks.map((c) => c.id)]),
      );
      replayProof = { automatic: automatic.groups, report, packet, proposals };
    } else if (nominate) {
      const store = new FileIngestionJobStore(join(root, 'jobs'));
      const before = await store.loadVersioned(job.id);
      const automatic = productReviewPlan(prepared);
      assert(
        !automatic.groups.some((g) =>
          g.ratings.some((r) => r.quantity === 'ambient_temperature_range'),
        ),
      );
      const doc = prepared.document_extractions[0]!;
      const capture = doc.source_capture.digest;
      const locators = doc.blocks
        .filter((b) => b.kind === 'text_block' && b.content?.includes('Ambient operating'))
        .map((b) => b.locator.path!);
      const { input, digest } = prepareInterpretationRequest(prepared, capture, locators);
      const v2 = prepareInterpretationContract(prepared, capture, locators);
      const packet: LocalInterpretation = native
        ? {
            kind: 'local-replay.v2',
            capture,
            locators,
            response: bindInterpretationReply(v2, {
              suggestions: [
                {
                  property: 'unclassified',
                  label: 'operating ambient thermal band',
                  value: { min: -12, max: 44 },
                  unit: 'degC',
                  conditions: [{ key: 'measurement_point', value: 'ambient', unit: 'text' }],
                  scope: 'asserted',
                  evidence: v2.input.evidence.map((e) => e.id),
                },
              ],
            }),
          }
        : {
            kind: 'local-replay.v1',
            capture,
            locators,
            response: JSON.stringify({
              version: 'interpretation.v1',
              request_digest: digest,
              suggestions: [
                {
                  model: input.model,
                  quantity: 'ambient_temperature_range',
                  unit: 'degC',
                  value: { max: 44, min: -12 },
                  basis: 'operating',
                  direction: 'none',
                  domain: 'none',
                  mode: 'all',
                  conditions: [],
                  citations: locators,
                },
              ],
            }),
          };
      const augmented = productReviewPlan(prepared, { replay: packet });
      assert.equal(
        augmented.interpretation?.incremental.length,
        1,
        JSON.stringify(augmented.interpretation),
      );
      await assert.rejects(
        service.stagePassageReplay(job.id, before.version, {
          ...packet,
          response: packet.response.replace('"max":44', '"max":43'),
        }),
      );
      await service.stagePassageReplay(job.id, before.version, packet);
      await assert.rejects(service.stagePassageReplay(job.id, before.version, packet));
      const reopened = await new FileIngestionJobStore(join(root, 'jobs')).loadVersioned(job.id);
      assert.notEqual(reopened.version, before.version);
      assert.deepEqual(reopened.job.preparation, before.job.preparation);
      assert.equal(reopened.job.authored_draft_imports, undefined);
      assert(!reopened.job.approval);
      const stored = reopened.job.passage_replays![0]!;
      assert.deepEqual(stored.packet, packet);
      assert.deepEqual(
        productReviewPlan(reopened.job.preparation!, { replay: stored.packet }),
        augmented,
      );
      replayProof = {
        automatic: automatic.groups,
        stored,
        input,
        report: augmented.interpretation,
      };
    }
    const disputed = prepared.document_extractions.flatMap((d) =>
      d.blocks.filter(
        (b) => b.kind === 'text_block' && b.content?.includes('load overload at 125%'),
      ),
    );
    if (!sides) {
      const pair = [
        'CONT-412 load overload at 125%: disconnect after 60 s.',
        'CONT-412 load overload at 125%: disconnect after 10 s.',
      ];
      assert.deepEqual(
        disputed.map((b) => b.content),
        competition === 'power' || competition === 'repeated' ? [...pair, ...pair] : pair,
      );
    }
    await listenForOperatorTest(server);
    const address = server.address();
    assert(address && typeof address !== 'string');
    const url = 'http://127.0.0.1:' + address.port + '/api/ingestion/jobs/' + job.id;
    const audit: { actor: Actor; path: string; body: unknown; status: number; error?: unknown }[] =
      [];
    // The role comes from this test's isolated authentication boundary, never the JSON body.
    async function request<T = Detail>(
      as: Actor,
      path: string,
      body?: unknown,
      status = 200,
      target = job.id,
    ): Promise<T> {
      actor = single && status !== 403 ? 'source_reviewer' : as;
      const response = await fetch(
        url.slice(0, -job.id.length) + target + path,
        body === undefined
          ? {}
          : {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            },
      );
      const payload = await response.json();
      assert.equal(response.status, status, path + ' ' + JSON.stringify(payload).slice(0, 500));
      audit.push({
        actor,
        path,
        body,
        status: response.status,
        ...(!response.ok ? { error: payload } : {}),
      });
      return payload as T;
    }
    let visualReceipt;
    if (visual) {
      const original = await request('source_reviewer', '');
      let current = original.prepared_consumer_review!;
      assert.equal(current.visuals?.length, 4);
      assert(
        !current.groups
          .flatMap((g) => g.ratings)
          .some((r) => [960, 1190].includes(Number(r.value))),
      );
      const items = current.visuals!,
        cap = items[0]!.capture;
      const pages = [];
      for (const n of [2, 3, 4])
        pages.push(
          await request<VisualPage>('source_reviewer', '/visual-page/review/' + cap + '/' + n),
        );
      assert(
        pages.every(
          (x) =>
            x.width === 1600 && x.height === 1200 && x.image.startsWith('data:image/png;base64,'),
        ),
      );
      const stamps = (...indices: number[]) => indices.map((i) => pages[i - 2]!.stamp);
      const originalVersion = current.job_version;
      const decide = async (
        concept: string,
        decision: Omit<VisualDecision, 'id' | 'expected_job_version'>,
        status = 200,
      ) => {
        const row = items.find((t) => t.finding.concept === concept)!;
        const body = { id: row.id, expected_job_version: current.job_version, ...decision };
        const result = await request('source_reviewer', '/visual-review', body, status);
        if (status === 200) current = result.prepared_consumer_review!;
      };
      await decide(
        'charge_power_limit',
        { action: 'confirm', inspected: stamps(2), rationale: 'Missing the final notes' },
        400,
      );
      // The questions concern these readings, not the shared panel heading.
      // Use the structured judgments the current reviewer actually submits.
      await decide('thermal ceiling', {
        action: 'hold',
        issue: 'condition',
        rationale:
          'Does the green curve give a guaranteed ceiling or an illustrative value at 45 degrees C?',
      });
      await decide('signal relationship', {
        action: 'reject',
        issue: 'measurement',
        rationale: 'Crossing is not a node. J2 goes to return.',
      });
      await decide('fuse example', {
        action: 'confirm',
        inspected: stamps(3),
        rationale: 'Illustration only. No mandatory fuse requirement.',
      });
      const corrected = {
        action: 'correct' as const,
        correction: { literal: '960', unit: 'W', conditions: ['nominal battery 48 V'] },
        inspected: stamps(2, 3, 4),
        rationale:
          'Read CONT-412 column in Table A, not adjacent CONT-413. Separate graph check required.',
      };
      await request(
        'product_reviewer',
        '/visual-review',
        { ...corrected, expected_job_version: current.job_version, id: items[0]!.id },
        403,
      );
      await decide('charge_power_limit', corrected);
      await request(
        'source_reviewer',
        '/visual-review',
        { ...corrected, id: items[0]!.id, expected_job_version: originalVersion },
        409,
      );
      const reopened = await new FileIngestionJobStore(join(root, 'jobs')).loadVersioned(job.id);
      assert.equal(reopened.job.visual_reviews?.length, 4);
      assert.equal(reopened.version, current.job_version);
      assert(
        current.groups
          .flatMap((g) => g.ratings)
          .some((r) => r.quantity === 'visual_observation' && r.use === 'reference'),
      );
      visualReceipt = { original, pages, history: reopened.job.visual_reviews, current };
    }
    const detail = await request('source_reviewer', '');
    if (scope === 'document') captureEngineeringProof('document-operator', detail);
    const view = detail.prepared_consumer_review!;
    if (native) {
      const audit = view.passage_audit?.[0];
      assert.equal(audit?.decision, 'offered');
      assert.equal(
        audit.provider[0]?.text,
        'CONT-412 Ambient operating temperature: -12 degC to +44 degC',
      );
      assert(audit.local.some((e) => e.text === 'CONT-412'));
    }
    const group = competition
      ? view.groups.find((g) => g.digest === source.content_hash)!
      : view.groups[0]!;
    assert(group, 'A supported statement group is required from this publication.');
    assert.equal(group.model, sides ? 'DD-130-A' : 'CONT-412');
    const charging = group.ratings.filter((r) => r.electrical_interface === battery);
    const loadCurrent = group.ratings.find((r) => r.quantity === 'rated_discharge_current')!;
    if (sides) {
      assert.deepEqual(group.ratings.map((r) => r.quantity).sort(), [
        'input_voltage_range',
        'output_voltage_range',
      ]);
      assert.deepEqual(
        group.ports.map((p) => p.id),
        [input, battery],
      );
    } else if (competition && competition !== 'late') {
      const currentDispute = competition === 'current';
      const disputedQuantity = currentDispute ? 'rated_charge_current' : 'charge_power_limit';
      const preferred = currentDispute ? 30 : 390;
      const other = currentDispute ? 20 : 290;
      const reconciliation = view.evidence_reconciliation;
      assert(reconciliation && reconciliation.version === 'publication-scope.v1');
      const conflict = reconciliation.decisions.find(
        (x) =>
          x.quantity === disputedQuantity && x.members.some(({ value }) => value === preferred),
      );
      assert(conflict && conflict.disposition === 'withheld');
      assert(conflict.reasons.includes('contradictory_values'));
      assert.deepEqual([...new Set(conflict.members.map(({ value }) => value))].sort(), [
        other,
        preferred,
      ]);
      assert(conflict.members.every((m) => m.quote && m.capture && m.locator));
      assert.equal(
        new Set(conflict.members.map((m) => m.capture)).size,
        competition === 'repeated' ? 1 : 2,
      );
      if (!currentDispute) assert(conflict.members.every((m) => m.nominal_v === 12));
      for (const candidate of view.groups)
        assert(
          !candidate.ratings.some(
            (r) => r.quantity === disputedQuantity && (r.value === other || r.value === preferred),
          ),
        );
      assert(charging.some((r) => r.quantity === 'charge_power_limit' && r.value === 780));
      assert(
        charging.some((r) =>
          currentDispute
            ? r.quantity === 'charge_power_limit' && r.value === 390
            : r.quantity === 'rated_charge_current' && r.value === 30,
        ),
      );
      // Submit the exact fact identifier of the original higher reading.
      // Withholding only in display code would let a stale client save it.
      const stale = prepared.proposals
        .flatMap((p) => p.semantic_assertions ?? [])
        .find(
          (a) =>
            a.target ===
              (currentDispute ? 'electrical.charge_current_a' : 'electrical.rated_power_w') &&
            a.normalized_value === preferred,
        );
      assert(stale, 'The disputed original still needs a source identity');
      await request(
        'source_reviewer',
        '/prepared-consumer-draft',
        {
          expected_job_version: view.job_version,
          group_id: group.id,
          port_ids: [input, battery],
          rating_ids: [stale.source_fact_id],
          rationale: 'Attempt to select one side only.',
          withheld_reason: 'Preserve the contradictory publication.',
        },
        409,
      );
      assert.equal((await service.getJob(job.id)).authored_draft_imports?.length ?? 0, 0);
    } else {
      assert.equal(group.ratings.length, visual ? 6 : nominate ? 5 : 4);
      assert.equal(charging.length, whole ? 4 : 3);
      assert.equal(charging.find((r) => r.quantity === 'rated_charge_current')!.value, 30);
      assert.equal(loadCurrent.requires_port, load);
      assert.equal(loadCurrent.value, 30);
      assert.deepEqual(
        charging
          .filter((r) => r.quantity === 'charge_power_limit')
          .map((r) => [r.value, r.unit, r.conditions])
          .sort(),
        [
          [390, 'W', [{ key: 'battery_voltage_v', value: 12, unit: 'V' }]],
          [780, 'W', [{ key: 'battery_voltage_v', value: 24, unit: 'V' }]],
          ...(whole
            ? [[visual ? 960 : 975, 'W', [{ key: 'battery_voltage_v', value: 48, unit: 'V' }]]]
            : []),
        ],
      );
    }
    const disputedReason = sides
      ? 'No current or power authorized by voltage evidence.'
      : 'The 125% load disconnect times conflict (10 s and 60 s). No overload permission or timing is asserted.';
    const first = await request('source_reviewer', '/prepared-consumer-draft', {
      expected_job_version: view.job_version,
      group_id: group.id,
      port_ids: scope === 'logical' ? [] : [input, battery],
      rating_ids: (sides
        ? group.ratings
        : nominate
          ? [
              ...charging,
              ...group.ratings.filter((r) => r.quantity === 'ambient_temperature_range'),
            ]
          : charging
      ).map((r) => r.id),
      rationale: sides
        ? 'Inspect both independently sourced DC operating ranges.'
        : 'Only PV input and charging output. Review both printed nominal classes independently.',
      withheld_reason: sides
        ? disputedReason
        : 'This first selection excludes the load output. A separate decision on it is required. ' +
          disputedReason,
    });
    const partial = first.authored_review!;
    const pendingScope = (await service.getJob(job.id)).authored_draft_imports!.at(-1)!.proposal
      .source_coverage!;
    if (!sides) assert(pendingScope.dispositions.length > 0);
    assert(pendingScope.dispositions.every((row) => row.outcome === 'unresolved'));
    assert(!partial.facts.some((f) => f.fact.quantity === 'rated_discharge_current' || f.review));
    if (competition === 'current')
      assert(!partial.facts.some((f) => f.fact.quantity === 'rated_charge_current'));
    else
      assert(
        partial.facts.some(
          (f) => f.fact.quantity === (sides ? 'input_voltage_range' : 'rated_charge_current'),
        ),
      );
    const selected =
      nominate || scope === 'logical' || scope === 'partial' || sides
        ? first
        : await request('source_reviewer', '/prepared-consumer-draft', {
            expected_job_version: first.prepared_consumer_review!.job_version,
            group_id: group.id,
            port_ids: [load],
            rating_ids: [loadCurrent.id],
            rationale: 'Include the separate load output at the printed rated current only.',
            withheld_reason: disputedReason,
          });
    const authored = selected.authored_review!;
    const review = (row: typeof authored, decisions: unknown[]) =>
      request('source_reviewer', '/authored-fact-review', {
        version: 'authored-fact-review-request.v1',
        expected_job_version: row.job_version,
        expected_snapshot: row.snapshot,
        proposal_digest: row.proposal_digest,
        actor_label: label('source_reviewer'),
        decisions,
      });
    const reviewed = (
      await review(
        authored,
        authored.facts.map(({ fact }) => ({
          fact_id: fact.id,
          outcome: 'accept',
          applicability: fact.conditions.length ? 'conditional' : 'exact_model',
          rationale:
            'Fictional fixture. Accept ' +
            fact.quantity +
            ' only at the stated interface, duty and printed conditions.',
          prior_decision_digest: null,
        })),
      )
    ).authored_review!;
    const prepareApproval = async (row: typeof authored) => {
      const base: AuthoredAdmissionRequest = {
        expected_job_version: row.job_version,
        review_snapshot: row.snapshot,
        proposal_digest: row.proposal_digest,
      };
      const preview = (selection: AuthoredAdmissionRequest) =>
        request<Preview>('product_reviewer', '/authored-admission-preview', selection);
      const open = await preview(base);
      const selection: AuthoredAdmissionRequest = open.unacknowledgedChecks.length
        ? {
            ...base,
            engineering_scope: {
              version: 'reviewed-engineering-scope.v1',
              exclusions: [],
              held_checks: open.unacknowledgedChecks.map((check) => ({
                check,
                rationale:
                  'No reviewed evidence for ' +
                  check +
                  ' in the selected fictional scope. Keep this check held.',
              })),
            },
          }
        : base;
      const ready = await preview(selection);
      assert.deepEqual(
        [...ready.pendingRoles, ...ready.pendingFacts, ...ready.unacknowledgedChecks],
        [],
      );
      const { selection: fields, reviewPackage } = ready;
      return {
        preview: ready,
        consent: {
          authored_admission: selection,
          approval: {
            schema_version: '1.0',
            artifact_kind: 'approval',
            id: fields.id,
            review_package: artifactReference('review_package', reviewPackage),
            review_package_snapshot: reviewPackageSnapshot(reviewPackage),
            semantic_snapshot: reviewPackage.semantic_snapshot,
            reviewer_id: label(single ? 'source_reviewer' : 'product_reviewer'),
            decision: 'approved',
            reviewed_at: new Date().toISOString(),
            promotion_decisions: {
              approved_fields: fields.approved_fields,
              evidence_acknowledged: true,
              product_role: fields.product_role,
              category: fields.category,
              topology_evidence: fields.topology_evidence,
            },
          },
        },
      };
    };
    const before = await prepareApproval(reviewed);
    if (single) {
      const endpoint = '/authored-admission-preview/selection';
      await request('engineering_verifier', endpoint, before.consent.authored_admission, 403);
      const projected = await request<import('../src/api.js').ReviewedSelection>(
        'source_reviewer',
        endpoint,
        before.consent.authored_admission,
      );
      assert.equal(projected.digest, before.preview.content_digest);
      assert(projected.digest && projected.proposal);
      assert.deepEqual(
        projected.fields,
        before.consent.approval.promotion_decisions.approved_fields,
      );
      assert.equal(
        projected.assignment.review_package_snapshot,
        before.consent.approval.review_package_snapshot,
      );
      assert.equal(projected.assignment.reviewer_id, label('source_reviewer'));
      assert(!('decision' in projected.assignment));
      assert(!(await service.getJob(job.id)).approval);
    }
    async function publishNotice() {
      const [page, ...other] = controllerPublications('late');
      const text = page!.body.text!.replace(
        '</h1>',
        '</h1><p>See mandatory Q2 correction for ' +
          challenge!.classes +
          ' rated power before use.</p><a href="q2.pdf">Technical bulletin Q2</a>',
      );
      const bytes = new TextEncoder().encode(text);
      publications = [
        {
          ...page!,
          body: { bytes, text },
          content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
        },
        ...other,
      ];
      const next = await service.createJob({ ...job.intake, id: 'fictional.notice' });
      const result = await service.prepareJob(next.id);
      assert(result.preparation?.status === 'review_ready');
      assert(
        reconciledEngineeringEvidence(result.preparation).inventory.exceptions.some(
          (e) => e.reason === 'missing_companion' && e.quote.includes('Q2'),
        ),
      );
      return next;
    }
    let current = before;
    if (
      scope === 'withdraw' ||
      scope === 'without-input' ||
      scope === 'withdraw-visual' ||
      scope === 'restore-visual' ||
      scope === 'withdraw-document' ||
      scope === 'restore-document' ||
      scope === 'withdraw-passage' ||
      scope === 'restore-passage'
    ) {
      const target = reviewed.facts.find((f) =>
        nominate
          ? whole
            ? f.fact.quantity === 'charge_power_limit' &&
              f.fact.normalized.value === (visual ? 960 : 975)
            : f.fact.quantity === 'ambient_temperature_range'
          : sides
            ? f.fact.quantity === 'input_voltage_range'
            : f.fact.quantity === 'charge_power_limit' && f.fact.normalized.value === 390,
      )!;
      const after = (
        await review(reviewed, [
          {
            fact_id: target.fact.id,
            outcome: 'defer',
            applicability: 'ambiguous',
            rationale: nominate
              ? 'Withdraw the operating envelope only.'
              : sides
                ? 'Withdraw only the input interval.'
                : 'Withdraw only the lower voltage class for this controlled comparison.',
            prior_decision_digest: target.review!.decision_digest,
          },
        ])
      ).authored_review!;
      const unchanged = (row: typeof authored) =>
        row.facts
          .filter((f) => f.fact.id !== target.fact.id)
          .map((f) => [f.fact.id, f.review?.decision_digest]);
      assert.deepEqual(unchanged(after), unchanged(reviewed));
      await request('product_reviewer', '/review/approve', before.consent, 409);
      assert(!(await service.getJob(job.id)).approval);
      current = await prepareApproval(after);
      assert.notEqual(
        current.consent.approval.review_package_snapshot,
        before.consent.approval.review_package_snapshot,
      );
      // Updating a version token must not let old product consent cover altered facts.
      await request(
        'product_reviewer',
        '/review/approve',
        { ...current.consent, approval: before.consent.approval },
        409,
      );
      assert(!(await service.getJob(job.id)).approval);
      if (
        scope === 'restore-passage' ||
        scope === 'restore-document' ||
        scope === 'restore-visual'
      ) {
        const restored = (
          await review(after, [
            {
              fact_id: target.fact.id,
              outcome: 'accept',
              applicability: 'exact_model',
              rationale: 'Recheck the named operating envelope on this exact version.',
              prior_decision_digest: after.facts.find((f) => f.fact.id === target.fact.id)!.review!
                .decision_digest,
            },
          ])
        ).authored_review!;
        assert.deepEqual(unchanged(restored), unchanged(reviewed));
        current = await prepareApproval(restored);
      }
    }
    assert.deepEqual(await readdir(canonical), []);
    if (firstAcquisition) {
      await setProfile('proposed');
      await request('product_reviewer', '/review/approve', current.consent, 409);
      assert(!(await service.getJob(job.id)).approval);
      await setProfile('reviewed');
    }
    if (challenge && challenge.stage !== 'current') {
      if (challenge.stage === 'admission')
        await request('product_reviewer', '/review/approve', current.consent);
      await publishNotice();
      if (challenge.stage === 'approval')
        await request('product_reviewer', '/review/approve', current.consent, 409);
      else await request('corpus_maintainer', '/finalize', { write: true }, 409);
      const state = await service.getJob(job.id);
      assert.equal(!!state.approval, challenge.stage === 'admission');
      assert(!state.finalization_request);
      assert.deepEqual(await readdir(canonical), []);
      throw rejectedChallenge;
    }
    await request('product_reviewer', '/review/approve', current.consent);
    if (firstAcquisition) {
      await setProfile('proposed');
      await request('corpus_maintainer', '/finalize', { write: true }, 409);
      assert(!(await service.getJob(job.id)).finalization_request);
      await setProfile('reviewed');
    }
    assert.deepEqual(await readdir(canonical), []);
    const admitted = await request('corpus_maintainer', '/finalize', { write: true });
    assert.equal(admitted.finalization?.write_status, 'written');
    const path = '/engineering-verification';
    const verifyStrict = async () => {
      const pending = await request<Verification>('engineering_verifier', path);
      assert.equal(pending.current, false);
      if (visual && scope !== 'withdraw-visual') {
        assert.equal(pending.visuals?.length, 1);
        assert.equal(pending.visuals![0]!.history.at(-1)?.correction?.literal, '960');
        await request(
          'engineering_verifier',
          path,
          { expected_snapshot: pending.snapshot, operator_label: 'missing inspection' },
          409,
        );
        await request(
          'engineering_verifier',
          path,
          {
            expected_snapshot: pending.snapshot,
            operator_label: 'wrong inspection',
            inspected: ['stale'],
          },
          409,
        );
      }
      const checkedPages = new Set<string>();
      for (const item of pending.visuals ?? [])
        for (const region of item.finding.visual.regions) {
          const page = await request<VisualPage>(
            'engineering_verifier',
            '/visual-page/verify/' + region.capture + '/' + region.page,
          );
          checkedPages.add(page.stamp);
        }
      const verification = {
        ...(pending.visuals?.length ? { inspected: [...checkedPages] } : {}),
        expected_snapshot: pending.snapshot,
        operator_label: label('engineering_verifier'),
      };
      await request('product_reviewer', path, verification, 403);
      await request(
        'engineering_verifier',
        path,
        { ...verification, expected_snapshot: 'sha256:' + '0'.repeat(64) },
        409,
      );
      assert(!(await request<Verification>('engineering_verifier', path)).current);
      const verified = await request<Verification>('engineering_verifier', path, verification);
      return { pending, verified };
    };
    async function readAutomatic() {
      assert.equal(
        admitted.finalization?.verification?.attempts.at(-1)?.status,
        'verified',
        JSON.stringify(admitted.finalization?.verification),
      );
      const durable = await service.getJob(job.id);
      const verified = await request<Verification>('source_reviewer', path);
      assert.equal(verified.current, true);
      assert.equal(audit.filter((x) => x.status === 200 && x.path === '/review/approve').length, 1);
      assert(!audit.some((x) => x.body && x.path === path));
      assert.deepEqual(
        [...new Set(audit.filter((x) => x.status === 200).map((x) => x.actor))],
        ['source_reviewer'],
      );
      const events = verified.record.engineering_verification_history as {
        actor?: unknown;
        policy_version: string;
      }[];
      assert.equal(events.length, 1);
      assert(!('actor' in events[0]!));
      assert.equal(events[0]!.policy_version, 'canonical-engineering-verification.v3');
      const pending = { record: durable.final_result!.write_result.proposal! };
      assert.equal(pending.record.verification_status, 'unverified');
      if (scope === 'visual') {
        const file = durable.final_result!.write_result.path!;
        const bytes = await readFile(file);
        const approved = structuredClone(pending.record) as unknown as {
          engineering_profile: {
            source_specification: { facts: { locator: string; conditions: unknown[] }[] };
          };
          weight_kg?: number;
        };
        const facts = approved.engineering_profile.source_specification.facts;
        const n = facts.findIndex((x) => x.locator.startsWith('visual.v1/'));
        assert(n >= 0 && facts[n].conditions.length > 0);
        const outcomes = [];
        const recover = async () =>
          (
            await request('source_reviewer', '/recover-admission', {})
          ).finalization!.verification!.attempts.at(-1)!;
        await request('source_reviewer', '/recover-admission', { approve: true }, 400);
        try {
          for (const change of ['lost condition', 'different evidence', 'omission', 'addition']) {
            const mutated = structuredClone(approved);
            const selected = mutated.engineering_profile.source_specification.facts;
            if (change === 'lost condition') selected[n].conditions = [];
            if (change === 'different evidence') selected[n].locator += '-substituted';
            if (change === 'omission') selected.splice(n, 1);
            if (change === 'addition') mutated.weight_kg = 99;
            const changed = stringify(mutated);
            await writeFile(file, changed);
            const result = await recover();
            assert.equal(result.status, 'content_mismatch');
            const path =
              change === 'addition'
                ? '/weight_kg'
                : '/engineering_profile/source_specification/facts/' +
                  n +
                  (change === 'lost condition'
                    ? '/conditions'
                    : change === 'different evidence'
                      ? '/locator'
                      : '');
            assert(
              result.differences?.some((x) => x.startsWith(path)),
              JSON.stringify(result),
            );
            assert.equal(await readFile(file, 'utf8'), changed);
            outcomes.push({ change, result });
          }
        } finally {
          await writeFile(file, bytes);
        }
        const restored = await recover();
        assert.equal(restored.status, 'verified');
        assert.deepEqual(await recover(), restored);
        assert.deepEqual((await service.getJob(job.id)).approval, durable.approval);
        assert.deepEqual(await readFile(file), bytes);
        captureEngineeringProof('automatic-challenges', { execution, outcomes, restored });
      }
      return { verified, pending };
    }
    const { pending, verified } = await (single ? readAutomatic() : verifyStrict());
    assert.equal(verified.current, true);
    const profile = component(verified.record).engineering_profile!.source_specification!;
    assert(profile.holds.some((note) => note.includes(disputedReason)));
    const facts = profile.facts;
    if (sides) {
      assert.equal(facts.filter((f) => f.quantity === 'output_voltage_range').length, 1);
    } else if (competition && competition !== 'late') {
      assert(!facts.some((f) => f.quantity === 'rated_discharge_current'));
      assert(facts.some((f) => f.quantity === 'charge_power_limit' && f.normalized.value === 780));
      assert.equal(
        facts.some((f) => f.quantity === 'rated_charge_current'),
        competition !== 'current',
      );
      assert.equal(
        facts.some((f) => f.quantity === 'charge_power_limit' && f.normalized.value === 390),
        competition === 'current',
      );
    } else {
      assert.equal(
        facts.filter((f) => f.quantity === 'rated_discharge_current').length,
        nominate || scope === 'logical' || scope === 'partial' ? 0 : 1,
      );
      assert.equal(
        facts.filter((f) => f.quantity === 'charge_power_limit').length,
        whole
          ? scope === 'withdraw-document' || scope === 'withdraw-visual'
            ? 2
            : 3
          : scope === 'withdraw'
            ? 1
            : 2,
      );
      assert(!facts.some((f) => /overload|timing/i.test(f.quantity)));
    }
    let later;
    if (challenge) {
      const saved = structuredClone(verified.record);
      const late = await publishNotice();
      const warm = await service.currentEngineeringRecord(saved);
      const fresh = isolatedService();
      assert.deepEqual(await fresh.currentEngineeringRecord(saved), warm);
      const historical = compareClasses(component(saved));
      const active = compareClasses(component(warm));
      for (const c of [historical.nominal, historical.other, active.nominal, active.other])
        check(c, charge, 'satisfied');
      for (const c of [historical.nominal, historical.other]) check(c, power, 'satisfied');
      check(active.nominal, power, 'unresolved');
      check(active.other, power, challenge.other ? 'unresolved' : 'satisfied');
      const { rename } = await import('node:fs/promises');
      const path = join(root, 'jobs', late.id + '.json');
      await rename(path, path + '.absent');
      await assert.rejects(
        isolatedService().currentEngineeringRecord(saved),
        /publication missing/,
      );
      await rename(path + '.absent', path);
      assert.deepEqual(await isolatedService().currentEngineeringRecord(saved), warm);
      assert.deepEqual(saved, verified.record);
    } else if (competition === 'late') {
      const saved = structuredClone(verified.record);
      const original = await service.currentEngineeringRecord(saved);
      const cache = structuredClone(original);
      const before = compareClasses(original);
      const pending = await service.createJob({ ...job.intake, id: 'fictional.still-open' });
      await service.prepareJob(pending.id);
      const open = async () =>
        (await request<Detail>('source_reviewer', '', undefined, 200, pending.id))
          .prepared_consumer_review!;
      const first = await open();
      const hasCurrent = (r: typeof first) =>
        r.groups.flatMap((g) => g.ratings).some((r) => r.quantity === 'rated_charge_current');
      assert(hasCurrent(first));
      const file = (await service.getJob(job.id)).final_result!.write_result.path!;
      const bytes = await readFile(file);
      // First discover a narrower exception. The prior rating has no
      // nominal-class condition. Only the overlapping point must suspend.
      publications = controllerPublications(competition, 'class');
      const conditionalJob = await service.createJob({
        ...job.intake,
        id: 'fictional.conditional',
      });
      await service.prepareJob(conditionalJob.id);
      const guardedClass = await service.currentEngineeringRecord(cache);
      const restricted = compareClasses(guardedClass);
      check(restricted.nominal, charge, 'unresolved');
      check(restricted.other, charge, 'satisfied');
      for (const run of [restricted.nominal, restricted.other]) check(run, power, 'satisfied');
      const initialInventory = reconciledEngineeringEvidence(prepared).inventory;
      // A dropped witness must never release a saved exclusion. An
      // unrelated retained document cannot replace the approved original.
      assert(currentEngineeringRecord(guardedClass, [initialInventory]).evidence_reconciliation);
      const changed = currentEngineeringRecord(cache, [
        {
          ...initialInventory,
          publications: initialInventory.publications.map((p) => ({ ...p, digest: null })),
        },
      ]);
      assert(
        changed.evidence_reconciliation?.holds.some((h) =>
          h.reasons.includes('approved_publication_missing'),
        ),
      );
      publications = controllerPublications(competition, true);
      const next = await service.createJob({ ...job.intake, id: 'fictional.later' });
      const preparedAgain = await service.prepareJob(next.id);
      assert(
        preparedAgain.preparation?.document_extractions.some((d) =>
          d.blocks.some((b) => b.content === 'CONT-412 rated DC charge output current: 20 A'),
        ),
      );
      // Obtain the current read before any operator comparison request.
      // The competing job has no reviewer, approval or verification.
      const warm = await service.currentEngineeringRecord(cache);
      const revised = await open();
      assert.equal(first.job_version, revised.job_version);
      assert(!hasCurrent(revised));
      assert(
        revised.evidence_reconciliation.decisions.some(
          (d) =>
            d.quantity === 'rated_charge_current' && d.reasons.includes('contradictory_values'),
        ),
      );
      assert(revised.groups.flatMap((g) => g.ratings).some((r) => r.value === 390));
      const updated = await request<Verification>('source_reviewer', path);
      const fresh = isolatedService();
      const restarted = await fresh.engineeringVerificationPreview(job.id, canonical);
      const cold = await fresh.currentEngineeringRecord(saved);
      for (const record of [updated.record, restarted.record, warm, cold]) {
        const guarded = component(record);
        const held = guarded.evidence_reconciliation?.holds;
        const disputed = facts.find((f) => f.quantity === 'rated_charge_current');
        assert(disputed);
        assert.deepEqual([...new Set(held?.map((h) => h.fact_id))], [disputed.id]);
        assert.deepEqual(
          guarded.engineering_verification_history,
          original.engineering_verification_history,
        );
      }
      assert.deepEqual(await readFile(file), bytes);
      assert.deepEqual(saved, verified.record);
      assert.deepEqual(cache, original);
      assert(!(await fresh.getJob(next.id)).approval);
      later = {
        restricted,
        guardedClass,
        first,
        revised,
        before,
        updated,
        restarted,
        warm,
        cold,
        saved,
        preparedAgain: preparedAgain.preparation,
      };
    }
    return {
      scope,
      later,
      ...(competition ? { publicationProof: { prepared, view } } : {}),
      ...(visualReceipt ? { visualReceipt } : {}),
      ...(replayProof ? { replayProof } : {}),
      source_digest: source.content_hash,
      disputed,
      group,
      partial: partial.draft,
      pendingScope,
      history: admitted.authored_review!.history,
      audit,
      preview: current.preview,
      finalization: admitted.finalization,
      ...(single ? { approved: (await service.getJob(job.id)).approved_verification } : {}),
      pending,
      verified,
    };
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
}

// Only the companion battery uses a synthetic event. The controller and its
// PV path come intact from the operator. P/I defines this test's requested
// DC boundary voltage. It cannot establish the nominal class by itself.
function connect(
  controller: ComponentLibraryRecord,
  {
    ambient,
    volts = 12,
    watts = 390,
    current = 30,
    vehicle = false,
    requestedInput,
    legacyPower,
    efficiency,
    omitClass = false,
    loadCurrent,
  }: {
    ambient?: number | null;
    volts?: number;
    watts?: number;
    current?: number;
    vehicle?: boolean;
    requestedInput?: number;
    legacyPower?: boolean;
    efficiency?: number;
    omitClass?: boolean;
    loadCurrent?: number;
  } = {},
) {
  const fn = controller.engineering_profile!.functional_model!.functions.find(
    (f) => f.kind === 'charge_controller',
  )!;
  const inlet = fn.interfaces.find((i) => i.role === 'input')!.port_id;
  const outlet = fn.interfaces.find((i) => i.role === 'battery')!.port_id;
  const path = controller.power_paths?.find((p) => p.from_port === inlet && p.to_port === outlet);
  assert(path);
  const operating = { min: volts - 2, max: volts + 4 };
  const record = syntheticFunctionalProduct(
    'battery',
    [
      {
        quantity: 'operating_voltage_range',
        value: operating,
        unit: 'V',
        direction: 'bidirectional',
      },
    ],
    [
      {
        id: 'BATT',
        label: 'Fictional battery terminal',
        domain: 'dc',
        direction: 'bidirectional',
        voltage_v: operating,
        source_fact_ids: [],
      },
    ],
  );
  const companion = verifySyntheticRecord({
    ...record,
    electrical: { nominal_voltage_v: volts },
    verification_status: 'verified' as const,
  });
  const context: FunctionalEngineeringContext = {
    version: 'functional-engineering.v2',
    ...(legacyPower ? { decision_basis: 'functional-decision-obligations.v1' as const } : {}),
    uses: [
      {
        id: 'charger',
        instance_id: 'charging.sun',
        function_id: 'function.charge_controller',
        mode: 'charging',
        direction: 'forward',
        power_path_id: path.id,
        conditions: [],
        ...(typeof ambient === 'number'
          ? { temperature_c: ambient, temperature_point: 'ambient' as const }
          : {}),
        current_a: current,
        output_power_w: watts,
        ...(efficiency !== undefined
          ? {
              efficiency_assumption: {
                fraction: efficiency,
                rationale: 'Fictional loaded operating point for the power-only calculation.',
              },
            }
          : {}),
        output_voltage_v: watts / current,
        ...(omitClass ? {} : { battery_nominal_voltage_v: volts }),
        ...(vehicle
          ? { ...(requestedInput !== undefined ? { input_voltage_v: requestedInput } : {}) }
          : {
              required_rating_checks: [
                'rated_charging_power',
                'rated_charging_current',
                ...(ambient !== undefined ? ['ambient'] : []),
              ] as ('ambient' | 'rated_charging_power' | 'rated_charging_current')[],
            }),
      },
      {
        id: 'bank',
        instance_id: 'storage',
        function_id: 'function.battery',
        mode: 'charge',
        input_voltage_v: watts / current,
        direction: 'reverse',
        conditions: [],
        current_a: current,
      },
    ],
    connections: [
      {
        id: 'charge-link',
        kind: 'charging',
        from_use_id: 'charger',
        to_use_id: 'bank',
        from_port_id: outlet,
        to_port_id: 'source.batt',
      },
    ],
  };
  if (loadCurrent !== undefined)
    context.uses.push({
      id: 'aux',
      instance_id: 'charging.sun',
      function_id: 'function.charge_controller',
      mode: 'load_output',
      direction: 'forward',
      conditions: [],
      current_a: loadCurrent,
      required_rating_checks: ['rated_discharge_current'],
    });
  const generation = generateArchitectures({
    schema_version: '2.0.0',
    assumptions: [],
    requirements: {
      id: 'fixture.connected-controller',
      fixed_house_voltage_v: volts,
      loads: [],
      storage: { required: true },
      charging_sources: [
        {
          id: 'sun',
          kind: vehicle ? 'vehicle' : 'solar',
          domain: vehicle
            ? { kind: 'dc', nominal_voltage_v: 12 }
            : { kind: 'pv_dc', nominal_voltage_v: 40 },
          required_output_power_w: watts,
        },
      ],
    },
  });
  const fixed = [
    { role_id: 'storage', component_id: companion.id },
    { role_id: 'charging.sun', component_id: controller.id },
  ];
  const selection = evaluateProductSelection({
    schema_version: '1.0.0',
    generation,
    candidate_id: generation.candidates[0]!.id,
    corpus: [companion, controller],
    fixed_existing: fixed,
    assemblies: [],
    functional_engineering: {
      context,
      instances: fixed.map((item) => ({ ...item, id: item.role_id })),
    },
  });
  const choices = selection.roles.map(({ role, candidates }) => {
    const product = candidates.find(
      (c) => c.component_id === (role.id === 'storage' ? companion : controller).id,
    )!;
    const binding = product.bindings.find((b) =>
      role.id === 'storage'
        ? b.witness.interfaces.dc === 'source.batt'
        : b.witness.interfaces.input === inlet &&
          b.witness.interfaces.dc === outlet &&
          Object.values(b.witness.paths).includes(path.id),
    )!;
    return { role_id: role.id, component_id: product.component_id, binding_id: binding.id };
  });
  const handoff = bindProductSelection(selection, choices, { functional_engineering: context });
  const installed = evaluateInstalledSystem(handoff.input, handoff.catalog);
  return { selection, choices, installed };
}

type Run = ReturnType<typeof connect>;
const power = 'charger.rated_charging_power';
const charge = 'charger.rated_charging_current';
const discharge = 'aux.rated_discharge_current';

function check(run: Run, id: string, status: 'satisfied' | 'blocked' | 'unresolved') {
  const selected = run.selection.functional_engineering!,
    installed = run.installed.functional_engineering!;
  const row = installed.checks.find((c) => c.id === id)!;
  assert(row, id);
  assert.equal(functionalCheckStatus(row, installed.version), status, id);
  assert.equal(
    functionalCheckStatus(
      selected.checks.find((c) => c.id === id)!,
      selected.version,
    ),
    status,
    'Selector ' + id,
  );
  assert.equal(
    run.installed.decisions.find((c) => c.id === 'functional:' + id)?.status,
    status,
    'Passport ' + id,
  );
  return row;
}

function compare(before: Run, after: Run) {
  const previous = new Map(before.installed.decisions.map((d) => [d.id, d.status]));
  const current = new Map(after.installed.decisions.map((d) => [d.id, d.status]));
  const ids = [...new Set([...previous.keys(), ...current.keys()])].sort();
  return ids
    .filter((id) => previous.get(id) !== current.get(id))
    .map((id) => ({ id, before: previous.get(id) ?? null, after: current.get(id) ?? null }));
}

// The 12 V demand lies between both pairs of disputed values. The
// 24 V point tests the independently agreed second row at its limit.
function compareClasses(record: ComponentLibraryRecord) {
  return {
    nominal: connect(record, { volts: 12, current: 24, watts: 300 }),
    other: connect(record, { volts: 24, current: 30, watts: 780 }),
  };
}

// Four disjoint disk-backed operator chains plus a cold restart use
// the same Windows CI allowance as the automatic verification suite.
it('withholds only conflicted controller uses, including after later acquisition [reconciliation]', async ({
  task,
}) => {
  const rows: Observation[] = [];
  function observe(scenario: string, runs: ReturnType<typeof compareClasses>, digest: string) {
    for (const [id, run, decision, nominal, demand, limit] of [
      ['current12', runs.nominal, charge, 12, 24, 30],
      ['power12', runs.nominal, power, 12, 300, 390],
      ['power24', runs.other, power, 24, 780, 780],
    ] as const) {
      const decisionId = 'functional:' + decision;
      const result = run.installed.decisions.find((d) => d.id === decisionId)?.status;
      assert(result === 'unresolved' || result === 'satisfied', decisionId);
      const checked = check(run, decision, result);
      const operands = checked.inputs as Record<string, unknown>;
      assert.equal(operands.battery_nominal_voltage_v, nominal);
      assert.equal(operands.actual, demand);
      assert.equal(operands.source, result === 'unresolved' ? null : limit);
      if (result === 'satisfied') assert(checked.fact_ids.length);
      else assert.equal(checked.cause, 'QUALIFICATION_OR_NORMALIZATION_FAILURE');
      assert.equal(run.choices.length, 2);
      rows.push({
        scenario,
        id,
        result,
        evidence: [digest, decisionId, checked.cause, ...checked.fact_ids],
      });
    }
  }
  for (const scenario of ['current', 'power', 'repeated', 'late'] as const) {
    const proof = await runOperator('partial', false, false, true, scenario);
    const { later } = proof;
    if (!later) {
      const runs = compareClasses(component(proof.verified.record));
      observe(scenario, runs, proof.source_digest);
      captureEngineeringProof('reconciliation-' + scenario, { execution, proof, runs });
      continue;
    }
    const after = compareClasses(component(later.updated.record));
    const restart = compareClasses(component(later.restarted.record));
    const history = compareClasses(component(later.saved));
    observe('initial', later.before, proof.source_digest);
    observe('late', after, proof.source_digest);
    observe('restart', restart, proof.source_digest);
    observe('history', history, proof.source_digest);
    for (const [a, b] of [
      [later.before, history],
      [after, restart],
    ] as const) {
      assert.equal(a.nominal.installed.passport_digest, b.nominal.installed.passport_digest);
      assert.equal(a.other.installed.passport_digest, b.other.installed.passport_digest);
    }
    for (const copy of [later.warm, later.cold]) {
      const run = connect(component(copy), { volts: 12, current: 24, watts: 300 });
      check(run, charge, 'unresolved');
      check(run, power, 'satisfied');
    }
    const functionalChanges = compare(later.before.nominal, after.nominal).filter((x) =>
      x.id.startsWith('functional:'),
    );
    assert.deepEqual(functionalChanges, [
      { id: 'functional:' + charge, before: 'satisfied', after: 'unresolved' },
    ]);
    captureEngineeringProof('reconciliation-late', {
      execution,
      proof,
      after,
      restart,
      history,
      changes: compare(later.before.nominal, after.nominal),
    });
  }
  assert.throws(() => verifyObservations('reconciliation', rows.slice(1)));
  assert.throws(() =>
    verifyObservations(
      'reconciliation',
      rows.map((row) =>
        row.scenario === 'late' && row.id === 'current12' ? { ...row, result: 'satisfied' } : row,
      ),
    ),
  );
  recordProof(task, 'reconciliation', rows);
}, 240000);

// Three independent durable review chains plus installed Passport evaluations
// exercise disk-backed snapshots repeatedly. Allow slower Windows CI workers.
it('keeps a partial controller interpretation through exact operator admission and a connected Passport', async () => {
  const partial = await runOperator('partial');
  const expanded = await runOperator('expanded');
  const withdrawn = await runOperator('withdraw');
  assert.equal(expanded.source_digest, partial.source_digest);
  assert.equal(withdrawn.source_digest, partial.source_digest);
  const low = component(partial.verified.record);
  const full = component(expanded.verified.record);
  const reduced = component(withdrawn.verified.record);
  const high = { volts: 24, watts: 780 };
  const cases = {
    pending: connect(component(partial.pending.record)),
    partial: connect(low),
    partialHigh: connect(low, high),
    exceededLow: connect(low, { watts: 391 }),
    exceededHigh: connect(low, { ...high, watts: 781 }),
    missingClass: connect(low, { omitClass: true }),
    equalOutputs: connect(full, { loadCurrent: 30 }),
    overCharge: connect(full, { current: 31, loadCurrent: 30 }),
    overLoad: connect(full, { loadCurrent: 31 }),
    equalOutputsHigh: connect(full, { ...high, loadCurrent: 30 }),
    withdrawn: connect(reduced, { loadCurrent: 30 }),
    withdrawnHigh: connect(reduced, { ...high, loadCurrent: 30 }),
  };
  for (const id of [charge, power]) {
    check(cases.pending, id, 'unresolved');
    check(cases.partial, id, 'satisfied');
    check(cases.partialHigh, id, 'satisfied');
  }
  for (const id of [
    'charge-link.domain',
    'charge-link.direction',
    'charge-link.voltage',
    'charge-link.regulated_charge',
  ]) {
    check(cases.partial, id, 'satisfied');
    check(cases.withdrawn, id, 'satisfied');
  }
  for (const id of [
    'charge-link.acceptance',
    'charger.pv_array',
    'charger.real_power',
    'charger.current',
  ]) {
    check(cases.partial, id, 'unresolved');
  }
  assert.equal(cases.partial.installed.result.status, 'unresolved');
  assert(!cases.partial.installed.decisions.some((d) => d.id === 'functional:' + discharge));
  const selected = (run: Run, id: string) =>
    check(run, id, 'satisfied').rating_applicability!.selected_fact_ids;
  function factId(quantity: string, value: number) {
    return full.engineering_profile!.source_specification!.facts.find(
      (f) => f.quantity === quantity && f.normalized.value === value,
    )!.id;
  }
  assert.deepEqual(selected(cases.partial, power), [factId('charge_power_limit', 390)]);
  assert.deepEqual(selected(cases.partialHigh, power), [factId('charge_power_limit', 780)]);
  check(cases.exceededLow, power, 'blocked');
  check(cases.exceededHigh, power, 'blocked');
  assert.equal(check(cases.missingClass, power, 'unresolved').cause, 'MISSING_INSTALLED_INPUT');
  check(cases.missingClass, charge, 'satisfied');
  const chargeId = factId('rated_charge_current', 30);
  const loadId = factId('rated_discharge_current', 30);
  assert.notEqual(chargeId, loadId);
  for (const run of [cases.equalOutputs, cases.withdrawn, cases.withdrawnHigh]) {
    assert.deepEqual(selected(run, charge), [chargeId]);
    assert.deepEqual(selected(run, discharge), [loadId]);
    assert(check(run, charge, 'satisfied').fact_ids.includes('prepared.' + battery));
    assert(check(run, discharge, 'satisfied').fact_ids.includes('prepared.' + load));
    check(run, 'aux.load_delivery', 'unresolved');
    check(run, 'charger.shared_occupancy', 'unresolved');
  }
  check(cases.overCharge, charge, 'blocked');
  check(cases.overCharge, discharge, 'satisfied');
  check(cases.overLoad, charge, 'satisfied');
  check(cases.overLoad, discharge, 'blocked');
  check(cases.withdrawn, power, 'unresolved');
  assert.deepEqual(selected(cases.withdrawnHigh, power), [factId('charge_power_limit', 780)]);
  const differences = {
    afterVerification: compare(cases.pending, cases.partial),
    omitClass: compare(cases.partial, cases.missingClass),
    overCharge: compare(cases.equalOutputs, cases.overCharge),
    overLoad: compare(cases.equalOutputs, cases.overLoad),
    withdrawLow: compare(cases.equalOutputs, cases.withdrawn),
    withdrawHigh: compare(cases.equalOutputsHigh, cases.withdrawnHigh),
  };
  assert.deepEqual(differences.withdrawLow, [
    { id: 'functional:' + power, before: 'satisfied', after: 'unresolved' },
  ]);
  assert.deepEqual(differences.withdrawHigh, []);
  // Restore through a fresh fictional job with new approval and verification.
  // The original scope and withdrawn record stay immutable.
  const replacement = await runOperator('expanded');
  const restored = connect(component(replacement.verified.record), { loadCurrent: 30 });
  const restoreChanges = compare(cases.withdrawn, restored);
  assert.deepEqual(restoreChanges, [
    { id: 'functional:' + power, before: 'unresolved', after: 'satisfied' },
  ]);
  assert.deepEqual(compare(cases.equalOutputs, restored), []);
  captureEngineeringProof(
    'fictional-controller-operator',
    {
      publication_base64: Buffer.from(controllerLayoutPdf('equal-outputs').body.bytes).toString(
        'base64',
      ),
      execution,
      restoration: { replacement, restored, restoreChanges },
      partial,
      expanded,
      withdrawn,
      cases,
      differences,
    },
    'Fictional controller PDF and isolated test principals only. A synthetic battery fixture supplies the second end of the charging connection. No real admissions, fitted observations, overload timing or complete-system approval.',
  );
}, 90000);

it('checks independent DC ranges through the operator with no sibling voltage or implied duty', async () => {
  const full = await runOperator('sides');
  const withdrawn = await runOperator('without-input');
  const run = (requestedInput?: number, output = 13, admission = full) =>
    connect(component(admission.verified.record), {
      vehicle: true,
      requestedInput,
      current: 5,
      watts: output * 5,
    });
  const cases = {
    applicable: run(12),
    exceeded: run(16),
    outputExceeded: run(12, 17),
    missing: run(),
    withdrawn: run(12, 13, withdrawn),
  };
  for (const [key, result] of Object.entries(cases)) {
    check(
      result,
      'charger.input_voltage',
      key === 'withdrawn' || key === 'missing'
        ? 'unresolved'
        : key === 'exceeded'
          ? 'blocked'
          : 'satisfied',
    );
    check(result, 'charger.output_voltage', key === 'outputExceeded' ? 'blocked' : 'satisfied');
    check(result, 'charger.efficiency', 'unresolved');
  }
  const withoutVoltage = { vehicle: true, current: 5, watts: 65 };
  const budget = connect(component(full.verified.record), { ...withoutVoltage, efficiency: 0.8 });
  const legacy = connect(component(full.verified.record), { ...withoutVoltage, legacyPower: true });
  assert.equal(legacy.installed.evaluator_revision, 'installed-system-proof/1.40.0');
  assert.equal(
    legacy.installed.input.requirements.functional_engineering?.battery_interface_basis,
    undefined,
  );
  assert.equal(
    budget.installed.input.requirements.functional_engineering?.battery_interface_basis,
    'battery-interface-voltage.v1',
  );
  assert(!legacy.installed.decisions.some((row) => row.id === 'functional:charger.efficiency'));
  assert.equal(budget.installed.evaluator_revision, 'installed-system-proof/1.43.0');
  check(budget, 'charger.input_voltage', 'unresolved');
  check(budget, 'charger.output_voltage', 'satisfied');
  const calculations = budget.installed.functional_engineering!.calculations;
  assert.equal(calculations.find((row) => row.id === 'charger.input_power')?.value, 65 / 0.8);
  assert(!calculations.some((row) => row.id === 'charger.input_current'));

  captureEngineeringProof(
    'fictional-charger-sides',
    {
      execution,
      budget,
      legacy,
      publication_base64: Buffer.from(controllerLayoutPdf('charger-sides').body.bytes).toString(
        'base64',
      ),
      full,
      withdrawn,
      cases,
      differences: compare(cases.applicable, cases.withdrawn),
    },
    'Isolated fictional charger, two model columns and shared output. DC voltage comparisons only.',
  );
}, 90000);

it('admits a first publication through a live profile with no earlier product or imprint and detects withdrawal at both write boundaries', async () => {
  const first = await runOperator('logical', true);
  const record = component(first.verified.record);
  const design = connect(record),
    exceeded = connect(record, { watts: 391 }),
    missing = connect(record, { omitClass: true });
  check(design, power, 'satisfied');
  check(exceeded, power, 'blocked');
  check(missing, power, 'unresolved');
  for (const result of [design, exceeded, missing]) check(result, charge, 'satisfied');
  captureEngineeringProof('first-acquisition', { first, design, exceeded, missing });
}, 120000);

it('binds class-specific charging without selecting physical terminals or the optional output', async () => {
  const logical = await runOperator('logical');
  const record = component(logical.verified.record);
  assert(!record.engineering_profile!.source_specification!.ports);
  const interfaces = record.engineering_profile!.functional_model!.functions[0]!.interfaces;
  assert.deepEqual(interfaces.map((i) => i.role).sort(), ['battery', 'input']);
  assert(interfaces.every((i) => i.physical_terminal_status === 'unknown'));
  const cases = {
    design: connect(record),
    high: connect(record, { volts: 24, watts: 780 }),
    exceeded: connect(record, { watts: 391 }),
    missing: connect(record, { omitClass: true }),
    optional: connect(record, { loadCurrent: 1 }),
  };
  for (const run of Object.values(cases)) check(run, charge, 'satisfied');
  check(cases.design, power, 'satisfied');
  check(cases.high, power, 'satisfied');
  check(cases.exceeded, power, 'blocked');
  check(cases.missing, power, 'unresolved');
  check(cases.optional, discharge, 'unresolved');
  captureEngineeringProof('logical-charge-path', { logical, cases });
}, 120000);

it.each([false, true])(
  'persists an independent passage and isolates its authority and operating comparison across a connected system (native v2 %s)',
  async (native) => {
    const original = await runOperator('passage', false, native),
      removed = await runOperator('withdraw-passage', false, native),
      again = await runOperator('restore-passage', false, native);
    const record = component(original.verified.record);
    const runs = {
      at: connect(record, { ambient: 44 }),
      above: connect(record, { ambient: 45 }),
      missing: connect(record, { ambient: null }),
      withdrawn: connect(component(removed.verified.record), { ambient: 44 }),
      restored: connect(component(again.verified.record), { ambient: 44 }),
    };
    for (const run of Object.values(runs)) {
      check(run, charge, 'satisfied');
      check(run, power, 'satisfied');
    }
    const id = 'charger.ambient';
    check(runs.at, id, 'satisfied');
    check(runs.above, id, 'blocked');
    check(runs.missing, id, 'unresolved');
    check(runs.withdrawn, id, 'unresolved');
    check(runs.restored, id, 'satisfied');
    assert.deepEqual(compare(runs.at, runs.restored), []);
    assert.deepEqual(
      compare(runs.at, runs.withdrawn)
        .filter((d) => d.id.startsWith('functional:'))
        .map((d) => d.id),
      ['functional:' + id],
    );
    captureEngineeringProof(native ? 'evidence-packet' : 'independent-passage', {
      original,
      removed,
      again,
      runs,
    });
  },
  180000,
);

it('reconciles a new rated power class from a complete publication and isolates its decision [documents]', async ({
  task,
}) => {
  const original = await runOperator('document'),
    removed = await runOperator('withdraw-document'),
    again = await runOperator('restore-document');
  const record = component(original.verified.record),
    at = { volts: 48, watts: 975 };
  const runs = {
    at: connect(record, at),
    above: connect(record, { ...at, watts: 976 }),
    missing: connect(record, { ...at, omitClass: true }),
    withdrawn: connect(component(removed.verified.record), at),
    restored: connect(component(again.verified.record), at),
    other: connect(component(removed.verified.record), { volts: 24, watts: 780 }),
  };
  for (const x of Object.values(runs)) check(x, charge, 'satisfied');
  for (const name of ['at', 'restored', 'other'] as const) check(runs[name], power, 'satisfied');
  check(runs.above, power, 'blocked');
  check(runs.missing, power, 'unresolved');
  check(runs.withdrawn, power, 'unresolved');
  assert.deepEqual(compare(runs.at, runs.restored), []);
  const proof = original.replayProof!;
  if (!('proposals' in proof) || !proof.proposals) throw Error('Missing provisional comparison');
  const [baseline, offered, excess] = proof.proposals.map(
    (a) => a.checks.find((x) => x.id === 'solar_charge_control.rated_charging_power')?.truth,
  );
  const truth = (x: Run) =>
    x.installed.functional_engineering!.checks.find((c) => c.id === power)!.truth;
  recordProof(
    task,
    'documents',
    Object.entries({
      baseline,
      offered,
      excess,
      verified: truth(runs.at),
      withdrawn: truth(runs.withdrawn),
      restored: truth(runs.restored),
      other: truth(runs.other),
      class_missing: truth(runs.missing),
    }).map(([id, result]) => ({
      scenario: 'published',
      id,
      result,
      evidence: proof.report!.diagnostics![0]!.provider.map((x) => x.text),
    })),
  );
  captureEngineeringProof('publication-reader', { original, removed, again, runs });
  assert.deepEqual(
    compare(runs.at, runs.withdrawn)
      .filter((d) => d.id.startsWith('functional:'))
      .map((d) => d.id),
    ['functional:' + power],
  );
}, 180000);

it('requires inspected original pixels before independent visual admission and use [visual]', async ({
  task,
}) => {
  const original = await runOperator('visual'),
    removed = await runOperator('withdraw-visual'),
    again = await runOperator('restore-visual');
  const device = component(original.verified.record);
  const point = { volts: 48, watts: 960 };
  const runs = {
    at: connect(device, point),
    above: connect(device, { ...point, watts: 961 }),
    missing: connect(device, { ...point, omitClass: true }),
    withdrawn: connect(component(removed.verified.record), point),
    restored: connect(component(again.verified.record), point),
    other: connect(device, { volts: 24, watts: 780 }),
  };
  for (const x of Object.values(runs)) check(x, charge, 'satisfied');
  const id = (x: Run, key = power) =>
    x.installed.functional_engineering!.checks.find((c) => c.id === key)!.truth;
  const proof = original.visualReceipt!;
  assert.deepEqual(
    compare(runs.at, runs.restored).filter((x) => x.id.startsWith('functional:')),
    [],
  );
  assert.deepEqual(
    compare(runs.at, runs.withdrawn)
      .filter((x) => x.id.startsWith('functional:'))
      .map((x) => x.id),
    ['functional:' + power],
  );
  const rating = proof.current.groups
    .flatMap((g) => g.ratings)
    .find((r) => r.quantity === 'charge_power_limit' && r.value === 960)!;
  const observed = {
    unconfirmed: proof.original
      .prepared_consumer_review!.groups.flatMap((g) => g.ratings)
      .some((x) => x.value === 960),
    corrected: rating.value,
    at: id(runs.at),
    above: id(runs.above),
    missing: id(runs.missing),
    withdrawn: id(runs.withdrawn),
    restored: id(runs.restored),
    other: id(runs.other),
    independent: id(runs.withdrawn, charge),
  };
  recordProof(
    task,
    'visual',
    Object.entries(observed).map(([id, result]) => ({
      scenario: 'pixels',
      id,
      result,
      evidence: rating.evidence.map((x) => x.locator),
    })),
  );
  captureEngineeringProof('visual-only', {
    original,
    removed,
    again,
    runs,
    observed,
    publication_base64: Buffer.from(visualManual().body.bytes).toString('base64'),
  });
}, 180000);

it('reopens one approved selection without a verifier principal [automatic]', async ({ task }) => {
  const visual = await runOperator('visual', false, false, true);
  const nonvisual = await runOperator('partial', false, false, true);
  const withdrawn = await runOperator('withdraw-visual', false, false, true);
  const restored = await runOperator('restore-visual', false, false, true);
  const at = { volts: 48, watts: 960, current: 20 };
  const device = component(visual.verified.record);
  const runs = {
    at: connect(device, at),
    above: connect(device, { ...at, watts: 961 }),
    missing: connect(device, { ...at, omitClass: true }),
    withdrawn: connect(component(withdrawn.verified.record), at),
    restored: connect(component(restored.verified.record), at),
    other: connect(device, { volts: 24, watts: 780 }),
    nonvisual: connect(component(nonvisual.verified.record), { volts: 12, watts: 390 }),
  };
  for (const x of Object.values(runs)) check(x, charge, 'satisfied');
  for (const name of ['above', 'missing', 'withdrawn', 'restored'] as const)
    assert.deepEqual(
      compare(runs.at, runs[name])
        .filter((x) => x.id.startsWith('functional:'))
        .map((x) => x.id),
      name === 'restored' ? [] : ['functional:' + power],
    );
  const rows = Object.entries(runs).map(([id, x]) => {
    const result = check(
      x,
      power,
      id === 'above'
        ? 'blocked'
        : ['missing', 'withdrawn'].includes(id)
          ? 'unresolved'
          : 'satisfied',
    );
    return {
      scenario: 'ordinary',
      id,
      result: result.truth,
      evidence: [visual.source_digest, nonvisual.source_digest, power],
    };
  });
  const authority = {
    approvals: visual.audit.filter((x) => x.path === '/review/approve' && x.status === 200).length,
    manual: visual.audit.filter((x) => x.path === '/engineering-verification' && x.body).length,
    automatic: visual.finalization.verification?.attempts.at(-1)?.status,
    independent: check(runs.withdrawn, charge, 'satisfied').truth,
  };

  // Controlled cross-over. The original visual test asks for 30 A, so P/I
  // gives 32 V at 960 W. At 20 A it gives 48 V. A policy comparison has to
  // replay equal demand, not attribute the resulting bank changes to a reader.
  // Compare both independent copies to the printed test fixture. A mutually
  // consistent authoring and readback error must still fail this witness.
  const printed = (record: unknown) => {
    const facts = component(record).engineering_profile!.source_specification!.facts;
    const powers = facts
      .filter((f) => f.quantity === 'charge_power_limit')
      .map((f) => [f.normalized, f.conditions, f.mode, f.direction, f.basis])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    assert.deepEqual(
      powers,
      [
        [390, 12],
        [780, 24],
        [960, 48],
      ].map(([w, v]) => [
        { unit: 'W', value: w },
        [{ key: 'battery_voltage_v', unit: 'V', value: v }],
        'charging',
        'output',
        'rated',
      ]),
    );
    assert.deepEqual(
      facts
        .filter((f) => f.quantity === 'rated_charge_current')
        .map((f) => [f.normalized, f.direction, f.mode, f.basis]),
      [[{ unit: 'A', value: 30 }, 'output', 'charging', 'rated']],
    );
  };
  printed(visual.pending.record);
  printed(visual.verified.record);
  const shifted = structuredClone(visual.pending.record) as {
    engineering_profile: {
      source_specification: {
        facts: Array<{ normalized: { value: unknown }; conditions: { value: number }[] }>;
      };
    };
  };
  shifted.engineering_profile.source_specification.facts.find(
    (f) => f.normalized.value === 960,
  )!.conditions[0]!.value = 24;
  assert.throws(() => printed(shifted));
  const project = { fixed_house_voltage_v: 48, charging: 'solar', storage: true };
  const equipment = [controllerId(visual.verified.record), 'fixture.operational.battery'];
  function controllerId(record: unknown) {
    return component(record).id;
  }
  const freeze = (operation: Record<string, unknown>) =>
    freezeOperatingRequest({ project, operation, equipment });
  let apparent = 0;
  for (const [name, point, record] of [
    ['at', at, device],
    ['above', { ...at, watts: 961 }, device],
    ['missing', { ...at, omitClass: true }, device],
    ['withdrawn', at, component(withdrawn.verified.record)],
    ['restored', at, component(restored.verified.record)],
  ] as const) {
    const other = { ...point, current: 30 };
    assert.throws(() => compareOperatingRequests(freeze(point), freeze(other)));
    assert.equal(
      compareOperatingRequests(freeze(point), freeze(other), 'requested charging current')
        .attributable,
      false,
    );
    const delta = compare(runs[name], connect(record, other));
    const affected = [
      'functional:bank.voltage',
      'functional:charge-link.acceptance',
      'inherited:storage',
      ...(name === 'above' ? [] : ['inherited:charging.sun']),
    ];
    assert.deepEqual(delta.map((x) => x.id).sort(), affected.sort());
    apparent += delta.length;
  }
  assert.equal(apparent, 19);
  recordProof(task, 'automatic', [
    {
      scenario: 'ordinary',
      id: 'unmatched',
      result: apparent,
      evidence: ['960 W / 20 A = 48 V', '960 W / 30 A = 32 V'],
    },
    ...rows,
    ...Object.entries(authority).map(([id, result]) => ({
      scenario: 'ordinary',
      id,
      result,
      evidence: [visual.source_digest, nonvisual.source_digest],
    })),
  ]);
  captureEngineeringProof('automatic-admission', {
    authority,
    visual,
    nonvisual,
    withdrawn,
    restored,
    runs,
  });
}, 240000);

const rejectedChallenge = Symbol('stopped before authority');
it('rechecks omitted and approved power independently at approval, admission and restart', async () => {
  for (const stage of ['approval', 'admission'] as const)
    await assert.rejects(
      runOperator('partial', false, false, true, 'late', {
        stage,
        classes: '48 V and 12 V',
        other: false,
      }),
      (e) => e === rejectedChallenge,
    );
  for (const [classes, other] of [
    ['12 V and 48 V', false],
    ['48000 mV and 12 V', false],
    ['12 V and 24 V', true],
    ['24 V and 12 V', true],
  ] as const)
    await runOperator('partial', false, false, true, 'late', { stage: 'current', classes, other });
}, 240000);
