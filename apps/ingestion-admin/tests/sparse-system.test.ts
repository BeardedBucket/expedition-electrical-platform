import { traceDesign, type Traces } from '../../../scripts/architecture-evidence.js';
import {
  verifyObservations,
  recordProof,
  type Observation,
} from '../../../scripts/architecture-proof.js';
// @vitest-environment node
import { positionedPdfSource } from '../../../packages/ingestion/tests/fixtures/positioned-pdf.js';
import { fictionalDistribution } from '../../../packages/ingestion/tests/fixtures/distribution-review.js';
import { listenForOperatorTest } from './fetchable-loopback.js';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'vitest';

import {
  LocalSnapshotStore,
  artifactReference,
  reviewPackageSnapshot,
  previewPreparedDesign,
  prepareProductionIngestReview,
  type AuthoredAdmissionRequest,
} from '@expedition/ingestion';
import {
  createMaintenanceAuthority,
  FileIngestionJobStore,
  IngestionJobService,
} from '@expedition/ingestion-runtime';
import {
  validateComponentLibraryRecord,
  type ComponentLibraryRecord,
} from '@expedition/engineering-core';

import {
  proposeElectricalDesign,
  type ProposedDesignRequest,
} from '../../../packages/engineering-core/src/proposed-design.js';
import type { jobDetail } from '../server/operator-views.js';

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

const specs = [
  [
    'fixed.epoch',
    'BT-44',
    'DC storage battery',
    [
      'Nominal voltage: 25.6 VDC',
      'Nominal capacity: 100 Ah',
      'Operating voltage: 20 to 29.2 VDC',
      'Continuous discharge current: 120 A',
    ],
  ],
  [
    'fixed.bluesea',
    'SW-88',
    'Single circuit ON/OFF DC switch',
    ['Maximum contact voltage: 48 VDC'],
  ],
  ['fixed.meanwell', 'CD-11', 'DC-DC converter', ['Nominal output voltage: 12 VDC']],
  [
    'panel-fuse',
    'FU-51',
    'Fuse',
    [
      'Fuse class: Class CC',
      'Voltage rating: 300 VDC',
      'Nominal current: 15 A',
      'Fuse series: QXR',
    ],
  ],
  [
    'panel-holder',
    'HS-41',
    'Fuse holder',
    [
      'Holder geometry: Class CC',
      'Occupied poles: 1',
      'Voltage rating: 600 VDC',
      'Nominal current: 30 A',
      'Recommended fuse series: QXR',
    ],
  ],
  [
    'output-dc',
    'BR-35',
    'Circuit breaker',
    ['DC protected poles: 1', 'Voltage rating: 250 VDC', 'Nominal current: 6 A'],
  ],
] as const;
const set = (i: number, n: number) =>
  [
    n === 13 ? [0] : n === 19 ? [2, 3] : n === 21 ? [0, 1, 2, 3] : [],
    n ? [0] : [],
    n ? [0] : [],
    n === 13 || !n ? [0, 1] : [0, 1, 2, 3],
    n === 13 || !n ? [0, 1, 2] : [0, 1, 2, 3, 4],
    n === 13 || !n ? [0, 1] : [0, 1, 2],
  ][i];

function publication(i: number, n: number, extra: string[] = [], matched = false) {
  const intake = {
    schema_version: '1.0',
    artifact_kind: 'product_intake',
    manufacturer: 'Summit',
  } as const;
  const [key, baseModel, name, baseLines] = specs[i]!;
  if (matched) assert.equal(i, 0);
  const model = matched ? 'AR-23' : baseModel;
  const lines = matched ? ['Nominal voltage: 24 VDC', ...baseLines.slice(1)] : baseLines;
  const text =
    '<html><head><script type="application/ld+json">' +
    JSON.stringify({ '@type': 'Organization', name: 'Summit', url: 'https://www.summit.test/' }) +
    '</script></head><body><main><h1>' +
    model +
    '</h1><h2>' +
    name +
    '</h2>' +
    [...lines.filter((_, k) => set(i, n)!.includes(k)), ...extra]
      .map((l) => '<p>' + l + '</p>')
      .join('') +
    '</main></body></html>';
  const bytes = Buffer.from(text),
    uri = 'https://www.summit.test/' + model;
  const source = {
    requested_uri: uri,
    final_uri: uri,
    response_status: 200,
    media_type: 'text/html',
    retrieved_at: '2026-10-03T00:00:00Z',
    body: { bytes },
    content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
  };
  const input = {
    ...intake,
    id: 'fixture.' + model.toLowerCase(),
    product_model: model,
    manufacturer_part_number: model,
    official_product_uri: uri,
  };

  return { key, source, input };
}
function design(equipment: ProposedDesignRequest['equipment']): ProposedDesignRequest {
  return {
    design: {
      schema_version: '2.0.0',
      assumptions: [
        {
          id: 'design',
          origin: 'project',
          statement: 'Modeled load and circuit budgets, without fitted evidence.',
        },
      ],
      requirements: {
        id: 'service',
        fixed_house_voltage_v: 24,
        storage: { required: true, minimum_nominal_energy_wh: 100 },
        loads: [{ id: 'out', domain: { kind: 'dc', nominal_voltage_v: 12 }, required_power_w: 60 }],
        charging_sources: [],
        operating_point: {
          version: 'engineering-operating-point.v1',
          coincident_load_ids: ['out'],
          external_supplies: [],
        },
      },
    },
    equipment,
    fixed: {},
    role_operations: {
      dc_conversion: {
        conditions: [],
        efficiency_assumption: { fraction: 0.8, rationale: 'Project sensitivity only' },
        orientation: 'vertical',
        altitude_m: 200,
        temperature_c: 25,
        temperature_point: 'ambient',
        rating_basis: 'continuous',
      },
    },
    radial_service: {
      assumption_id: 'design',
      duration_h: 1,
      isolation: 'closed',
      input: {
        device: 'fuse',
        holder_mounting: 'modeled',
        budget_a: 3.2,
        maximum_drop_v: 0.5,
        working_voltage_v: { min: 24, max: 29.2 },
      },
      output: {
        device: 'breaker',
        budget_a: 5,
        poles_in_series: 1,
        maximum_drop_v: 0.3,
        working_voltage_v: { min: 12, max: 12 },
      },
    },
  };
}

// Each run gets a new canonical root, isolated operator and synthetic reviewers.
// Approval is content-specific even when the same publication is replayed.
function schedule(restricted: boolean, redundant = false) {
  const source = positionedPdfSource({
    sheet: [
      [40, 763, 16, 'Example Electrical'],
      [40, 738, 12, 'Single Circuit ON/OFF'],
      [40, 714, 12, 'Battery Switch'],
      [40, 692, 12, 'ZS-7 / ZS-9'],
      [40, 660, 10, 'Specifications'],
      ...(redundant
        ? ([
            [40, 640, 8, 'Intermittent Rating: 2 min. (test point)'],
            [300, 640, 8, '390 A DC'],
            [40, 620, 8, 'Continuous Rating:'],
            [300, 620, 8, '110 A DC'],
            [40, 600, 8, 'Cable Size to Meet Ratings*'],
            [300, 600, 8, '2/0 AWG'],
            [40, 580, 8, 'Maximum Voltage Rating'],
            [300, 580, 8, '48 VDC'],
            [40, 500, 10, 'Installation'],
            [40, 480, 8, '*'],
            [40, 460, 8, 'Reducing cable sizes will reduce current ratings'],
          ] as const)
        : ([
            [40, 640, 8, 'Continuous Rating:'],
            [300, 640, 8, '110 A DC'],
            [40, 620, 8, 'Maximum Voltage Rating'],
            [300, 620, 8, '48 VDC'],
            [40, 600, 11, restricted ? 'Operating Limit' : 'Dimensions'],
            [40, 580, 8, restricted ? 'Only when open' : 'Width: 33 mm'],
            [40, 560, 10, 'Installation'],
            [40, 540, 8, 'Reducing cable sizes will reduce current ratings'],
          ] as const)),
    ],
  });
  const input = {
    ...publication(1, 21).input,
    product_model: 'ZS-7',
    manufacturer_part_number: 'ZS-7',
    official_product_uri: source.requested_uri,
  };
  const profiles = [
    fictionalDistribution({
      schema_version: '1.2',
      id: 'fixture.switch',
      profile_status: 'reviewed',
      manufacturer: 'Summit',
      publisher: 'Summit',
      official_domains: ['manufacturer.example'],
      strategies: [],
      provenance: {
        source_artifact: 'fixture',
        observed_source_content_hash: 'sha256:' + 'a'.repeat(64),
      },
    }),
  ];
  return { source, input, profiles };
}
function converterSupply(operating = false) {
  const { source, input } = publication(2, 21);
  const bytes = Buffer.from(
    source.body.bytes
      .toString()
      .replace('<main>', '<main><section>')
      .replace(
        '</main>',
        '<p>Finish: Grey</p><table>' +
          [
            [operating ? 'Input operating voltage range' : 'Input voltage range', '20 to 30 VDC'],
            [operating ? 'Continuous output power at 24 VDC input' : 'Output power, rated', '60 W'],
            [
              operating ? 'Continuous output current at 24 VDC input' : 'Output current, rated',
              '5 A',
            ],
            [
              operating ? 'Output operating voltage range' : 'Adjustable output range',
              '10 to 14 VDC',
            ],
          ]
            .map(([k, v]) => '<tr><th>' + k + '</th><td>' + v + '</td></tr>')
            .join('') +
          '</table></section></main>',
      ),
  );
  return {
    source: {
      ...source,
      body: { bytes },
      content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
    },
    input,
  };
}
async function admitFixture(
  publicationData:
    | ReturnType<typeof schedule>
    | ReturnType<typeof publication>
    | ReturnType<typeof converterSupply>,
  withdraw?: string,
  single = false,
) {
  const { source, input } = publicationData;
  const root = await mkdtemp(join(tmpdir(), 'fictional-switch-'));
  const canonical = join(root, 'canonical');
  const service = new IngestionJobService({
    // Preserve the stricter multi-person controls. The independent switch
    // series exercises the routine single-principal policy.
    verificationPolicy: single ? 'automatic' : 'independent-person',
    store: new FileIngestionJobStore(join(root, 'jobs')),
    preparationRequest: () => ({
      ...('profiles' in publicationData ? { profiles: publicationData.profiles } : {}),
      adapter: {
        async capture() {
          return { status: 'success', source, issues: [] };
        },
      },
      policy: {
        max_captured_candidates: 0,
        retention_status: 'retained',
        snapshot_store: new LocalSnapshotStore(join(root, 'snapshots')),
      },
    }),
  });
  let actor: Actor = 'source_reviewer';
  const authority = createMaintenanceAuthority({
    corpusId: 'fictional-switch-test',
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

    const job = await service.createJob(input);
    await service.prepareJob(job.id);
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
    ): Promise<T> {
      actor = single ? 'source_reviewer' : as;
      const response = await fetch(
        url + path,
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
    const view = (await request('source_reviewer', '')).prepared_consumer_review!;
    const group = view.groups[0]!;
    assert(group, 'A supported statement group is required from this publication.');

    const selected = await request('source_reviewer', '/prepared-consumer-draft', {
      expected_job_version: view.job_version,
      group_id: group.id,
      port_ids: [],
      rating_ids: group.ratings.map((r) => r.id),
      rationale:
        'Use the exact fictional publication and keep each marking within its printed scope.',
      withheld_reason: 'Exclude every other marking.',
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
          applicability:
            fact.conditions.length ||
            fact.unresolved_conditions.length ||
            fact.scope?.restrictions.length
              ? 'conditional'
              : 'exact_model',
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
    let before = await prepareApproval(reviewed);
    if (withdraw) {
      const prior = before;
      const row = reviewed.facts.find((f) => f.fact.quantity === withdraw)!;
      const revised = (
        await review(reviewed, [
          {
            fact_id: row.fact.id,
            outcome: 'defer',
            applicability: 'ambiguous',
            rationale: 'Withdraw only the selected ' + withdraw + '.',
            prior_decision_digest: row.review!.decision_digest,
          },
        ])
      ).authored_review!;
      before = await prepareApproval(revised);
      await request(
        'product_reviewer',
        '/review/approve',
        { ...before.consent, approval: prior.consent.approval },
        409,
      );
      assert(!(await service.getJob(job.id)).approval);
    }

    await request('product_reviewer', '/review/approve', before.consent);
    const admitted = await request('corpus_maintainer', '/finalize', { write: true });
    assert.equal(admitted.finalization?.write_status, 'written');
    const path = '/engineering-verification';
    if (single) {
      const checked = await request<Verification>('source_reviewer', path);
      assert.equal(checked.current, true);
      const saved = await service.getJob(job.id);
      assert.equal(saved.final_result!.write_result.proposal!.verification_status, 'unverified');
      assert.equal(saved.verification_attempts?.at(-1)?.status, 'verified');
      assert.equal(audit.filter((r) => r.path === '/review/approve' && r.status === 200).length, 1);
      assert(!audit.some((r) => r.path === path && r.body));
      const record = component(checked.record);
      assert(!('actor' in (checked.record.engineering_verification_history as object[])[0]!));
      return {
        record,
        audit,
        group,
        profile: record.engineering_profile!.source_specification!,
        checks: saved.verification_attempts,
      };
    }
    const pending = await request<Verification>('engineering_verifier', path);
    assert.equal(pending.current, false);
    const verification = {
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
    assert.equal(verified.current, true);
    const profile = component(verified.record).engineering_profile!.source_specification!;

    return { record: component(verified.record), audit, group, profile };
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
}

it('constructs from independent sparse publications and compares the same contact before and after admission [witness] [restrictions] [lifecycle]', async ({
  task,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'fictional-design-'));
  try {
    async function prepare(i: number, n: number, extra: string[] = []) {
      const { key, source, input } = publication(i, n, extra);
      const p = await prepareProductionIngestReview({
        intake: input,
        adapter: {
          async capture() {
            return { status: 'success', source, issues: [] };
          },
        },
        policy: { retention_status: 'retained', snapshot_store: new LocalSnapshotStore(root) },
      });
      return { key, v: previewPreparedDesign(p), p };
    }
    const trial = async (n: number) => {
      const equipment = [];
      for (const i of specs.keys()) {
        const { key, v } = await prepare(i, n);
        const projected = v.alternatives[0];
        assert(projected?.record, key + ' ' + projected?.hold);
        equipment.push({ id: key, record: projected.record });
      }
      const request = design(equipment);
      const result = proposeElectricalDesign(request).alternatives[0]!;
      assert(result.radial?.constructed, JSON.stringify(result.holds).slice(0, 580));
      return request;
    };
    for (const n of [0, 13, 19]) await trial(n);
    const first = await trial(21);
    // Removing all optional rows after preparation must preserve the
    // same explicit function as deleting those rows before acquisition.
    const ablated = structuredClone(first);
    for (const i of [0, 1, 2]) {
      const { key, v, p } = await prepare(i, 21);
      const quantities = v.groups[0]!.ratings.map((r) => r.quantity);
      const left = previewPreparedDesign(p, quantities).alternatives[0];
      assert(left?.record, key + ' ' + left?.hold);
      assert(
        !previewPreparedDesign(p, [...quantities, 'supported_function']).alternatives[0]?.record,
      );
      ablated.equipment.find((x) => x.id === key)!.record = left.record;
    }
    const reduced = proposeElectricalDesign(ablated).alternatives[0]!;
    assert(reduced.radial?.constructed);
    assert.equal(
      reduced.radial.decisions.find((q) => q.id === 'disconnect.marking.max_contact_voltage')
        ?.truth,
      'UNKNOWN',
    );
    assert(!(await prepare(3, 21)).v.groups[0]?.independent_function);
    // DC in the schedule is a witness to the switch function. The same
    // contact rating is never a substitute for a voltage limit or fitted state.
    const supports: Traces = {},
      relations: Traces = {},
      operating: Traces = {};
    const switchProof: Observation[] = [];
    const switches: Record<string, unknown> = {};
    for (const [scenario, extra, withdraw] of [
      ['sole', false, []],
      ['removed', false, ['max_contact_voltage']],
      ['redundant', true, []],
      ['remaining', true, ['max_contact_voltage']],
    ] as const) {
      const { input, profiles, source } = schedule(false, extra);
      const prepared = await prepareProductionIngestReview({
        intake: input,
        profiles,
        adapter: {
          async capture() {
            return { status: 'success', source, issues: [] };
          },
        },
        policy: { retention_status: 'retained', snapshot_store: new LocalSnapshotStore(root) },
      });
      const preview = previewPreparedDesign(prepared, withdraw);
      assert.deepEqual(
        preview.groups.flatMap((g) => g.ratings.map((r) => r.quantity)).sort(),
        extra
          ? ['contact_current', 'max_contact_voltage', 'timed_contact_current']
          : ['max_contact_voltage'],
      );
      const candidate = preview.alternatives[0]!;
      const request = structuredClone(first);
      const selected = request.equipment.find((e) => e.id === specs[1][0])!;
      if (candidate.record) selected.record = candidate.record;
      else {
        assert.equal(
          scenario,
          'removed',
          JSON.stringify([
            candidate.hold,
            preview.groups.map((g) => g.ratings.map((r) => r.quantity)),
          ]),
        );
        assert.equal(candidate.hold, 'No remaining supporting statement in this publication group');
        request.equipment = request.equipment.filter((e) => e !== selected);
      }
      const result = proposeElectricalDesign(request).alternatives[0]!;
      const radial = result.radial!;
      const id = 'disconnect.marking.max_contact_voltage';
      const check = radial.decisions.find((q) => q.id === id);
      const amps = 'disconnect.marking.contact_current';
      const current = radial.decisions.find((q) => q.id === amps);
      if (scenario === 'redundant') {
        for (const [budget, expected] of [
          [110, 'YES'],
          [111, 'NO'],
          [undefined, 'UNKNOWN'],
        ] as const) {
          const trial = structuredClone(request);
          trial.radial_service!.input!.budget_a = budget;
          const changed = proposeElectricalDesign(trial).alternatives[0]!.radial!;
          assert.equal(changed.decisions.find((q) => q.id === amps)?.truth, expected);
          assert.deepEqual(
            changed.decisions.find((q) => q.id === id),
            check,
          );
        }
      }
      const binding = radial.decisions.find((q) => q.id === 'disconnect')!;
      const missing = proposeElectricalDesign(first)
        .alternatives[0]!.radial!.decisions.filter(
          (q) => !radial.decisions.some((r) => r.id === q.id),
        )
        .map((q) => q.id);
      assert.deepEqual(
        missing,
        scenario === 'removed' ? ['disconnect.requested_continuity', id, amps] : [],
      );
      assert.equal(binding.truth, scenario === 'removed' ? 'UNKNOWN' : 'YES');
      assert.equal(!!result.assembled, radial.constructed);
      switchProof.push(
        {
          scenario,
          id: 'construction',
          result: radial.constructed,
          evidence: [binding.id, source.content_hash],
        },
        {
          scenario,
          id: amps,
          result: current?.truth ?? 'ABSENT',
          evidence: current?.evidence ?? [binding.id, source.content_hash],
        },
        {
          scenario,
          id: check?.id ?? id,
          result: check?.truth ?? 'ABSENT',
          evidence: check?.evidence ?? [binding.id, source.content_hash],
        },
      );
      supports[scenario] = traceDesign(request, result, preview.groups[0]!);
      switches[scenario] = { preview, request, result, missing };
    }
    recordProof(task, 'witness', switchProof, supports);
    const restricted: Record<string, unknown> = {};
    const limits: Observation[] = [];
    for (const [scenario, note] of [
      ['spaced', '60 W only at 20 V input voltage.'],
      ['joined', '60W only at 20 V input voltage.'],
      ['temperature', '60 W only at 25 °C.'],
      ['temperature-joined', '60W only at 25 °C.'],
      ['inverted', 'At 20 V input voltage only: 60 W.'],
      ['active', '60 W output power requires a 20 V input.'],
      ['passive', 'A 20 V input is required for 60 W output power.'],
      ['needed', 'An input of 20V is needed to deliver 60W output power.'],
      ['scaled', '0.06 kW only at 20 V input voltage.'],
    ] as const) {
      const power = scenario.startsWith('temperature')
        ? 'Rated output power: 60 W'
        : 'Continuous output power at 24 VDC input: 60 W';
      const { key, v } = await prepare(2, 21, [
        power,
        'Continuous output current at 24 VDC input: 5 A',
        'Input operating voltage range: 20 to 30 VDC',
        'Output operating voltage range: 10 to 14 VDC',
        note,
      ]);
      const record = v.alternatives[0]?.record;
      assert(record && record.verification_status === 'unverified');
      const holds = v.evidence.interfaces[0]!.holds;
      assert.equal(holds.length, 1);
      for (const literal of [note, power])
        assert(holds[0]!.evidence.some((e) => e.text === literal && e.locator));
      assert.deepEqual(
        v.groups[0]!.ratings.map((r) => r.quantity),
        ['output_voltage_nominal', 'output_current', 'input_voltage_range', 'output_voltage_range'],
      );
      const request = structuredClone(first);
      request.radial_service!.operating_voltage_v = 24;
      request.equipment.find((e) => e.id === key)!.record = record;
      const result = proposeElectricalDesign(request).alternatives[0]!;
      const radial = result.radial!;
      assert.equal(!!result.assembled, radial.constructed);
      const literal = radial.decisions.find((x) => x.id === 'conversion.marking.output_power')!;
      assert(!literal.covered_by);
      limits.push(
        { scenario, id: 'construction', result: radial.constructed, evidence: [record.id] },
        { scenario, id: literal.id, result: literal.truth, evidence: literal.evidence },
      );
      for (const q of result.checks!.filter((q) =>
        ['dc_conversion.real_power', 'dc_conversion.current', 'dc_conversion.authority'].includes(
          q.id,
        ),
      )) {
        assert.equal(q.authority?.kind, 'provisional_source');
        limits.push({ scenario, id: q.id, result: q.truth, evidence: [q.cause, ...q.fact_ids] });
      }
      relations[scenario] = traceDesign(request, result, v.groups[0]!);
      restricted[scenario] = { v, request, result };
    }
    recordProof(task, 'restrictions', limits, relations);
    const plate = [
      'Rated output current: 5 A',
      'Rated output power: 60 W',
      'Input voltage range: 20 to 30 VDC',
      'Adjustable output range: 10 to 14 VDC',
    ];
    async function markings(extra: string[], power: number, volts: number) {
      const req = structuredClone(first);
      const { key, v } = await prepare(2, 21, extra);
      const record = v.alternatives[0]?.record;
      assert(record);
      req.equipment.find((x) => x.id === key)!.record = record;
      req.design.requirements.loads[0]!.required_power_w = power;
      req.radial_service!.operating_voltage_v = volts;
      const result = proposeElectricalDesign(req).alternatives[0]!;
      const relations =
        result.radial?.decisions.filter((d) => d.id.startsWith('conversion.marking.')) ?? [];
      assert.equal(relations.length, 4);
      return relations.map((d) => d.truth);
    }
    assert.deepEqual(await markings(plate, 60, 20), ['YES', 'YES', 'YES', 'YES']);
    assert.deepEqual(await markings(plate, 61, 19), ['NO', 'YES', 'NO', 'NO']);
    assert.deepEqual(await markings(plate.slice(1), 60, 24), ['YES', 'YES', 'UNKNOWN', 'YES']);
    assert.deepEqual(await markings(plate, 60, 24), ['YES', 'YES', 'YES', 'YES']);

    const measure = (volts: number, record?: ComponentLibraryRecord) => {
      const req = structuredClone(first);
      req.radial_service!.input!.working_voltage_v!.max = volts;
      if (record) req.equipment.find((x) => x.id === specs[1][0])!.record = record;
      const res = proposeElectricalDesign(req).alternatives[0]!;
      return res.radial?.decisions.find((d) => d.id === 'disconnect.marking.max_contact_voltage')
        ?.truth;
    };
    assert.equal(measure(48), 'YES');
    assert.equal(measure(49), 'NO');
    for (const extra of [['Maximum contact voltage: 60 VDC'], ['No load only'], ['SW-99 only']])
      assert(!(await prepare(1, 21, extra)).v.alternatives[0]?.record);
    const approved = await admitFixture(publication(1, 21), undefined, true);
    assert.equal(
      measure(48, approved.record),
      'YES',
      JSON.stringify([
        Object.keys(approved.record),
        approved.record.product_role,
        approved.record.switching,
        approved.record.ports,
      ]),
    );
    assert.equal(measure(49, approved.record), 'NO');
    const withdrawn = await admitFixture(publication(1, 21), 'max_contact_voltage', true);
    assert.equal(measure(49, withdrawn.record), 'UNKNOWN');
    const restored = await admitFixture(publication(1, 21), undefined, true);
    assert.equal(measure(49, restored.record), 'NO');
    assert.equal(measure(48, restored.record), 'YES');
    if (process.env.WAVE3_ENGINEERING_PROOFS) {
      const dir = process.env.WAVE3_ENGINEERING_PROOFS;
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, 'sparse-switch.json'),
        JSON.stringify({ execution, approved, withdrawn, restored, first }),
        { flag: 'wx' },
      );
    }

    const plain = await admitFixture(schedule(false));
    const ambiguous = await admitFixture(schedule(true));
    assert.equal(measure(48, plain.record), 'YES');
    assert.equal(measure(49, plain.record), 'NO');
    assert.equal(measure(48, ambiguous.record), 'UNKNOWN');
    const disputed = ambiguous.group.ratings.find((x) => x.quantity === 'max_contact_voltage');
    assert.equal(disputed?.mode, 'unknown');
    assert(disputed.evidence.some((e) => e.text === 'Only when open'));
    assert(
      ambiguous.profile.facts.some(
        (x) => x.quantity === 'max_contact_voltage' && x.disposition === 'evidence_ambiguity',
      ),
    );
    // The functional comparison binds both active components. Verification
    // of a converter alone cannot authorize a design with a provisional bank.
    const bank = await admitFixture(publication(0, 21));
    const loaded = await admitFixture(converterSupply(true));
    const loadedLess = await admitFixture(converterSupply(true), 'output_power');
    const loadedAgain = await admitFixture(converterSupply(true));
    const applied = (
      record: ComponentLibraryRecord,
      watts = 60,
      volts = 24,
      withBank: ComponentLibraryRecord | false = bank.record,
    ) => {
      const request = structuredClone(first);
      request.equipment.find((x) => x.id === specs[2][0])!.record = record;
      if (withBank) request.equipment.find((x) => x.id === specs[0][0])!.record = withBank;
      request.design.requirements.loads[0]!.required_power_w = watts;
      request.radial_service!.operating_voltage_v = volts;
      const result = proposeElectricalDesign(request).alternatives[0]!;
      const plate = result.radial!.decisions.filter((d) => d.id.startsWith('conversion.marking.'));
      assert(plate.every((x) => x.truth === 'UNKNOWN'));
      const scope = plate.map((d) => d.covered_by?.truth ?? 'UNKNOWN');
      return { request, result, scope };
    };
    const operations = {
      unverified: applied(loaded.record, 60, 24, false),
      nominal: applied(loaded.record),
      low: applied(loaded.record, 60, 20),
      over: applied(loaded.record, 61),
      removed: applied(loadedLess.record),
      back: applied(loadedAgain.record),
    };
    assert.deepEqual(
      operations.nominal.scope,
      ['YES', 'YES', 'YES', 'YES'],
      JSON.stringify(operations.nominal.result.checks?.slice(3, 9)),
    );
    assert.deepEqual(operations.unverified.scope, Array(4).fill('UNKNOWN'));
    assert.deepEqual(operations.low.scope, ['YES', 'YES', 'UNKNOWN', 'UNKNOWN']);
    assert.deepEqual(operations.over.scope, ['YES', 'YES', 'NO', 'NO']);
    assert.deepEqual(operations.removed.scope, ['YES', 'YES', 'YES', 'UNKNOWN']);
    assert.deepEqual(operations.back.scope, operations.nominal.scope);
    const converter = await admitFixture(converterSupply());
    const less = await admitFixture(converterSupply(), 'output_power');
    const again = await admitFixture(converterSupply());
    const run = (
      record: ComponentLibraryRecord,
      demand: number,
      storage?: ComponentLibraryRecord,
    ) => {
      const request = structuredClone(first);
      if (storage) request.equipment.find((x) => x.id === specs[0][0])!.record = storage;
      request.equipment.find((x) => x.id === specs[2][0])!.record = record;
      request.design.requirements.loads[0]!.required_power_w = demand;
      const result = proposeElectricalDesign(request).alternatives[0]!;
      assert(result.radial?.constructed);
      assert.equal(
        result.checks?.find((d) => d.id === 'dc_conversion.real_power')?.truth,
        'UNKNOWN',
      );
      return { request, result };
    };
    const atLimit = run(converter.record, 60),
      over = run(converter.record, 61),
      removed = run(less.record, 60),
      back = run(again.record, 60);
    const compare = (trial: typeof atLimit) =>
      trial.result
        .radial!.decisions.filter((d) => d.id.startsWith('conversion.marking.'))
        .map((d) => d.truth);
    assert.deepEqual(compare(atLimit), ['YES', 'YES', 'YES', 'YES']);
    assert.deepEqual(compare(over), ['YES', 'YES', 'NO', 'NO']);
    assert.deepEqual(compare(removed), ['YES', 'YES', 'YES', 'UNKNOWN']);
    assert.deepEqual(compare(back), compare(atLimit));
    // Preserve the incompatible publication and its original outcomes.
    // Independently admit the matching bank through the same operator.
    const matchedBank = await admitFixture(publication(0, 21, [], true));
    const matched = {
      nominal: applied(loaded.record, 60, 24, matchedBank.record),
      low: applied(loaded.record, 60, 20, matchedBank.record),
      over: applied(loaded.record, 61, 24, matchedBank.record),
      removed: applied(loadedLess.record, 60, 24, matchedBank.record),
      back: applied(loadedAgain.record, 60, 24, matchedBank.record),
      plate: run(converter.record, 60, matchedBank.record),
      'plate-over': run(converter.record, 61, matchedBank.record),
      'plate-removed': run(less.record, 60, matchedBank.record),
      'plate-back': run(again.record, 60, matchedBank.record),
      'wrong-bank': operations.nominal,
      provisional: operations.unverified,
    };
    const rows: Observation[] = [];
    for (const [scenario, { result, request }] of Object.entries(matched)) {
      const radial = result.radial!;
      assert.equal(!!result.assembled, radial.constructed);
      const prepared =
        scenario === 'plate-removed'
          ? less
          : scenario === 'plate-back'
            ? again
            : scenario.startsWith('plate')
              ? converter
              : scenario === 'removed'
                ? loadedLess
                : scenario === 'back'
                  ? loadedAgain
                  : loaded;
      operating[scenario] = traceDesign(request, result, prepared.group);
      if (scenario === 'wrong-bank') assert(result.holds.some((x) => x.id === 'role.storage'));
      rows.push({
        scenario,
        id: 'construction',
        result: radial.constructed,
        evidence: request.equipment.map((x) => x.record.id),
      });
      for (const q of result.checks!.filter((q) =>
        [
          'dc_conversion.authority',
          'dc_conversion.terminals',
          'dc_conversion.input_voltage',
          'dc_conversion.output_voltage',
          'dc_conversion.current',
          'dc_conversion.real_power',
        ].includes(q.id),
      )) {
        assert.equal(
          q.authority?.kind,
          scenario === 'provisional' ? 'provisional_source' : 'admitted_source',
        );
        if (q.truth !== 'UNKNOWN') assert(q.fact_ids.length);
        if (q.id === 'dc_conversion.real_power' && q.truth !== 'UNKNOWN') {
          assert.equal(q.inputs?.source, 60);
          assert.equal(q.inputs?.actual, scenario === 'over' ? 61 : 60);
          assert.equal(q.rating_applicability?.ratings[0]?.conditions[0]?.operating, 24);
        }
        rows.push({ scenario, id: q.id, result: q.truth, evidence: [q.cause, ...q.fact_ids] });
      }
      for (const mark of radial.decisions.filter((x) => x.id.startsWith('conversion.marking.'))) {
        rows.push({
          scenario,
          id: mark.id,
          result: [mark.truth, mark.covered_by ?? null],
          evidence: mark.evidence,
        });
      }
    }
    // Keep the correct NO and substitute citations, then perturb the
    // referenced source or trace independently of the observed verdict.
    const target = rows.find((x) => x.scenario === 'over' && x.id === 'dc_conversion.real_power')!;
    const amps = rows.find((x) => x.scenario === 'over' && x.id === 'dc_conversion.current')!;
    assert.equal(target.result, 'NO');
    for (const evidence of [
      amps.evidence,
      ['unrelated nonempty citation'],
      [target.evidence[0]!, amps.evidence[1]!],
    ]) {
      assert.throws(
        () =>
          verifyObservations(
            'lifecycle',
            rows.map((r) => (r === target ? { ...r, evidence } : r)),
            operating,
          ),
        /consumer citations/,
      );
    }
    for (const edit of [
      'condition',
      'direction',
      'digest',
      'locator',
      'property',
      'model',
      'use',
      'link',
    ]) {
      const clone = JSON.parse(JSON.stringify(operating.over));
      const fact = clone.record.spec.facts.find(
        (f: { quantity: string }) => f.quantity === 'output_power',
      );
      if (edit === 'condition') fact.conditions[0].value = 20;
      if (edit === 'direction') fact.direction = 'input';
      if (edit === 'digest') fact.context_digest = operating.plate!.group.digest;
      if (edit === 'locator')
        fact.locator = clone.record.spec.facts.find(
          (f: { quantity: string }) => f.quantity === 'output_current',
        ).locator;
      if (edit === 'property') fact.quantity = 'output_current';
      if (edit === 'model') clone.group.model += 'B';
      if (edit === 'use') clone.uses[0].input_voltage_v = 20;
      if (edit === 'link')
        clone.decisions.find(
          (d: { id: string }) => d.id === 'conversion.marking.output_power',
        ).covered_by.id = amps.id;
      assert.throws(
        () => verifyObservations('lifecycle', rows, { ...operating, over: clone }),
        undefined,
        edit,
      );
    }
    recordProof(task, 'lifecycle', rows, operating);

    if (process.env.WAVE3_ENGINEERING_PROOFS)
      await writeFile(
        join(process.env.WAVE3_ENGINEERING_PROOFS, 'transfer-lifecycle.json'),
        JSON.stringify({
          execution,
          bank,
          loaded,
          loadedLess,
          loadedAgain,
          operations,
          matched,
          matchedBank,
          origins: { lifecycle: operating, restrictions: relations, witness: supports },
          proof: { lifecycle: rows, restrictions: limits, witness: switchProof },
          restricted,
          switches,
          plain,
          ambiguous,
          converter,
          less,
          again,
          atLimit,
          over,
          removed,
          back,
        }),
        { flag: 'wx' },
      );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60000);
