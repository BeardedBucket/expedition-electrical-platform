// @vitest-environment node
// Project-authored, invented products and source pages. Human actions below are
// test-author-controlled fixtures, never real operator review or product approval.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateComponentLibraryRecord } from '@expedition/engineering-core';
import { bindInstalledOperating } from '../../engineering-core/src/installed-operating-bridge.js';
import { missionBatteryLimit } from '../../engineering-core/src/mission-storage.js';
import { captureEngineeringProof } from '../../engineering-core/tests/fixtures/engineering-proof.js';
import { IngestionJobService } from '../src/job-service.js';
import { FileIngestionJobStore } from '../src/job-store.js';
import {
  artifactDigest,
  artifactReference,
  LocalSnapshotStore,
  replaySourceCaptureSnapshot,
  reviewPackageSnapshot,
  suggestEngineeringProfileSources,
  type HumanAdjudicationIntent,
  type ReviewReadyProductionIngest,
} from '@expedition/ingestion';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (
      dirname(resolve(root)) !== resolve(tmpdir()) ||
      !basename(root).startsWith('wave2-source-review-')
    )
      throw new Error('Unowned cleanup target');
    await rm(root, { recursive: true, force: true });
  }
});
const html = `<html><head><script type="application/ld+json">{"@graph":[{"@type":"Organization","name":"Invented Labs","url":"https://example.test"},{"@type":"Product","name":"Invented Panel","sku":"NP-12"}]}</script></head><body><main><h1>Invented Panel</h1><h2>Description</h2><div>
<ul><li><strong>Product Code</strong><span>NP-12</span></li><li><strong>Open-Circuit Voltage (Voc)</strong><span>26V</span></li><li><strong>Maximum Power (Pmax)</strong><span>180W</span></li></ul>
<ul><li><strong>Operating condition</strong><span>All specifications at 25°C; coefficient domain is unknown.</span></li></ul>
</div></main></body></html>`;
async function fixture(sourceHtml = html, model = 'NP-12', part: string | undefined = 'NP-12') {
  const root = await mkdtemp(join(tmpdir(), 'wave2-source-review-'));
  roots.push(root);
  const store = new FileIngestionJobStore(join(root, 'jobs'));
  const bytes = new TextEncoder().encode(sourceHtml);
  const make = () =>
    new IngestionJobService({
      store,
      preparationRequest: () => ({
        adapter: {
          capture: async (r) => ({
            status: 'success',
            issues: [],
            source: {
              requested_uri: r.uri,
              final_uri: r.uri,
              retrieved_at: '2026-10-13T00:00:00Z',
              media_type: 'text/html',
              content_hash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
              body: { bytes, text: sourceHtml },
            },
          }),
        },
        policy: {
          max_captured_candidates: 0,
          max_recursion_depth: 0,
          retention_status: 'retained',
          snapshot_store: new LocalSnapshotStore(join(root, 'snapshots')),
        },
      }),
    });
  const service = make();
  const created = await service.createJob({
    schema_version: '1.0',
    artifact_kind: 'product_intake',
    id: 'synthetic.wave2.intake',
    manufacturer: 'Invented Labs',
    product_model: model,
    ...(part ? { manufacturer_part_number: part } : {}),
    official_product_uri: 'https://example.test/spec',
    submitted_at: '2026-10-13T00:00:00Z',
  });
  const job = await service.prepareJob(created.id);
  if (job.preparation?.status !== 'review_ready') throw new Error(JSON.stringify(job.error));
  return { make, service, store, job, root, p: job.preparation };
}
function intent(p: ReviewReadyProductionIngest): HumanAdjudicationIntent {
  const suggestion = suggestEngineeringProfileSources(
    p.intake,
    p.document_extractions,
    p.qualified_facts,
  ).find(
    (s) =>
      s.statement.mapping?.kind === 'engineering_profile_fact' &&
      s.statement.mapping.quantity === 'voc_v',
  );
  if (!suggestion) throw new Error('No native suggestion');
  return {
    version: 'human-adjudication.v1',
    group_id: 'synthetic.native-voc',
    replaces_fact_ids: suggestion.replaces_fact_ids ?? [],
    action: suggestion.replaces_fact_ids?.length ? 'correct' : 'add',
    disposition: 'ready',
    rationale:
      'Controlled fixture: inspect full source-owned row and keep the source temperature condition',
    statements: [suggestion.statement],
  };
}
describe('Wave 2 native source to durable human correction', () => {
  it.each(['external shunt', 'direct current', 'direct current without ambient'] as const)(
    'admits an independently reviewed shunt measurement scope or direct path through the installed monitor consumer (%s)',
    async (path) => {
      const direct = path !== 'external shunt';
      const conditioned = path !== 'direct current without ambient';
      const [model, part] = !conditioned
        ? ['Juniper Lantern Meter', 'JM-11']
        : direct
          ? ['Juniper Panel Meter', 'JM-10']
          : ['Birch Gauge', 'BG-18'];
      const rows = direct
        ? [
            [
              'Accuracy of current measurement',
              '±0.08 % of reading; range -10 to 10 A' +
                (conditioned ? '; ambient 10 to 40 °C' : ''),
            ],
            ['Measurement circuit domain', 'DC'],
          ]
        : [
            [
              'Accuracy of current measurement',
              '±0.05 % of reading; range -250 to 250 A; ambient 20 to 30 °C; with a 250 A / 75 mV shunt',
            ],
            [
              'Accuracy of voltage measurement',
              '±0.2 % of full scale; range 18 to 32 V; ambient 10 to 40 °C',
            ],
            ['Shunt (included)', '250 A / 75 mV'],
            ['Measurement circuit domain', 'DC'],
            ['Maximum shunt measurement current', '260 A'],
          ];
      const specifications = rows
        .map(([label, value]) => `<tr><td>${label}</td><td>${value}</td></tr>`)
        .join('');
      const source = `<html><head><script type="application/ld+json">{"@graph":[{"@type":"Organization","name":"Invented Labs","url":"https://example.test"},{"@type":"Product","name":"${model}","sku":"${part}","additionalProperty":[{"@type":"PropertyValue","name":"DC input power port supply","value":"18 to 32 VDC"}]}]}</script></head><body><main><h1>${model}</h1><section><h2>Technical Specifications</h2><table><tr><th colspan="2">Measurement</th></tr>${specifications}</table></section></main></body></html>`;
      const f = await fixture(source, model, part);
      const selectors = [
        'instrument_current_accuracy_percent',
        'instrument_measurement_domain',
        ...(direct
          ? []
          : [
              'instrument_voltage_accuracy_percent',
              'instrument_shunt_rating',
              'instrument_shunt_measurement_max_a',
            ]),
      ];
      const suggestions = suggestEngineeringProfileSources(
        f.p.intake,
        f.p.document_extractions,
        f.p.qualified_facts,
      ).filter(
        ({ statement }) =>
          statement.mapping?.kind === 'engineering_profile_fact' &&
          selectors.includes(statement.mapping.quantity!),
      );
      expect(suggestions).toHaveLength(selectors.length);
      await f.service.recordHumanAdjudication(f.job.id, {
        expected_review_snapshot: reviewPackageSnapshot(f.p.review_package),
        actor_label: 'Fictional source reviewer',
        intent: {
          version: 'human-adjudication.v1',
          group_id: direct ? 'fictional.juniper-measurement' : 'fictional.birch-measurement',
          replaces_fact_ids: [
            ...new Set(suggestions.flatMap(({ replaces_fact_ids }) => replaces_fact_ids ?? [])),
          ],
          action: suggestions.some(({ replaces_fact_ids }) => replaces_fact_ids?.length)
            ? 'correct'
            : 'add',
          disposition: 'ready',
          rationale: direct
            ? 'The direct measurement specification names the DC quantity and denominator and retains every condition stated in the source.'
            : 'The manual gives exact accuracy, separate shunt transfer, circuit domain and measurement ceiling.',
          statements: suggestions.map(({ statement }) => statement),
        },
      });
      const replayed = await f.make().getJob(f.job.id);
      const prepared = replayed.preparation;
      if (prepared?.status !== 'review_ready')
        throw Error('Expected a prepared measurement candidate');
      const approval = {
        schema_version: '1.0' as const,
        artifact_kind: 'approval' as const,
        id: direct ? 'approval.fictional.juniper-monitor' : 'approval.fictional.birch-monitor',
        review_package: artifactReference('review_package', prepared.review_package),
        review_package_snapshot: reviewPackageSnapshot(prepared.review_package),
        semantic_snapshot: prepared.review_package.semantic_snapshot,
        reviewer_id: 'fixture.admission-reviewer',
        reviewed_at: '2026-10-14T00:00:00Z',
        decision: 'approved' as const,
        promotion_decisions: {
          approved_fields: ['ports', 'engineering_profile'],
          evidence_acknowledged: true,
          product_role: 'monitor' as const,
          category: 'monitor',
        },
      };
      await f.service.submitApproval(f.job.id, approval);
      const destinationRoot = join(f.root, 'canonical');
      await mkdir(destinationRoot);
      const admitted = await f.service.finalizeJob(f.job.id, { destinationRoot, write: true });
      expect(admitted.final_result?.write_result.status).toBe('written');
      const pending = await f.service.engineeringVerificationPreview(f.job.id, destinationRoot);
      expect(pending.current).toBe(false);
      await f.service.verifyEngineering(
        f.job.id,
        destinationRoot,
        pending.snapshot,
        'Fictional engineering verifier',
      );
      const verified = await f.service.engineeringVerificationPreview(f.job.id, destinationRoot);
      const parsed = validateComponentLibraryRecord(verified.record);
      if (!parsed.ok) throw Error(parsed.errors.join(', '));
      const record = parsed.value;
      type Monitoring = NonNullable<
        Parameters<typeof bindInstalledOperating>[2]['uses'][number]['monitoring']
      >;
      const compare = (monitoring: Monitoring, sourceRecord = record) =>
        bindInstalledOperating(
          {
            architecture: {
              installation: {
                schema_version: '1.0.0',
                id: 'fixture.monitor-measured-scope',
                name: 'Independent measurement scope',
                status: 'selected',
                component_instances: [
                  { id: 'monitor', component_id: record.id, status: 'selected' },
                ],
              },
              power_topology: {
                domains: [{ id: 'supply', kind: 'dc', nominal_voltage_v: 24 }],
                bindings: [
                  {
                    id: 'monitor.supply',
                    instance_id: 'monitor',
                    port_id: 'supply',
                    domain_id: 'supply',
                  },
                ],
                edges: [],
              },
            },
            requirements: {
              id: 'fixture.monitor-point',
              supplies: [],
              load_states: [],
              battery_banks: [],
            },
            assumptions: [],
          },
          [sourceRecord],
          {
            version: 'installed-operating-scenario.v1',
            uses: [
              {
                instance_id: 'monitor',
                monitoring,
              },
            ],
          },
        );
      const status = (value: ReturnType<typeof compare>, code: string) =>
        value.checks.find((item) => item.code === code)?.status;
      if (direct) {
        const current: Monitoring = {
          quantity: 'dc_current',
          basis: 'reading',
          max_error_percent: 0.1,
          measured_value: 4,
          temperature_c: 25,
        };
        const scoped = compare(current);
        const strict = compare({ ...current, max_error_percent: 0.05 });
        const outside = compare({ ...current, measured_value: 11 });
        const missingAmbient = compare({ ...current, temperature_c: undefined });
        const pendingAuthority = compare(current, pending.record as typeof record);
        expect(status(scoped, 'measurement_accuracy_bound')).toBe('ELIGIBLE');
        expect(status(strict, 'measurement_accuracy_bound')).toBe('BLOCKED');
        expect(status(outside, 'measurement_accuracy_conditions_applicability_unknown')).toBe(
          'UNRESOLVED',
        );
        expect(status(pendingAuthority, 'measurement_accuracy_authority_unresolved')).toBe(
          'UNRESOLVED',
        );
        expect(status(pendingAuthority, 'measurement_accuracy_bound')).toBeUndefined();
        if (conditioned)
          expect(
            status(missingAmbient, 'measurement_accuracy_conditions_applicability_unknown'),
          ).toBe('UNRESOLVED');
        else {
          expect(status(missingAmbient, 'measurement_accuracy_bound')).toBe('ELIGIBLE');
          expect(missingAmbient.warnings).toContainEqual(
            expect.objectContaining({
              code: 'published_rating_conditions_unstated',
              instance_id: 'monitor',
            }),
          );
        }
        captureEngineeringProof(
          conditioned
            ? 'ordinary-fitted-monitor-direct-current'
            : 'ordinary-fitted-monitor-unstated-ambient',
          {
            publication: source,
            approval,
            record,
            outcomes: { scoped, strict, outside, missingAmbient, pendingAuthority },
          },
        );
        return;
      }
      const current: Monitoring = {
        quantity: 'dc_current',
        basis: 'reading',
        max_error_percent: 0.1,
        measured_value: 10,
        temperature_c: 25,
        measurement_path: 'external_shunt',
        shunt_current_a: 250,
        shunt_drop_mv: 75,
        current_path_a: 260,
      };
      const scoped = compare(current);
      const exceeded = compare({ ...current, current_path_a: 261 });
      const mismatch = compare({ ...current, shunt_current_a: 500, shunt_drop_mv: 50 });
      const voltage: Monitoring = {
        quantity: 'dc_voltage',
        basis: 'full_scale',
        max_error_percent: 0.25,
        measured_value: 24,
        temperature_c: 25,
      };
      const voltageInRange = compare(voltage);
      const voltageLimit = compare({ ...voltage, max_error_percent: 0.15 });
      const wrongBasis = compare({ ...voltage, basis: 'reading' });
      const voltageOutside = compare({ ...voltage, measured_value: 36 });
      expect(status(scoped, 'measurement_accuracy_bound')).toBe('ELIGIBLE');
      expect(status(scoped, 'measurement_shunt_explicit_limit')).toBe('ELIGIBLE');
      expect(status(exceeded, 'measurement_shunt_explicit_limit')).toBe('BLOCKED');
      expect(status(mismatch, 'measurement_accuracy_shunt_applicability_unknown')).toBe(
        'UNRESOLVED',
      );
      expect(status(mismatch, 'measurement_shunt_limit_applicability_unknown')).toBe('UNRESOLVED');
      expect(status(scoped, 'measurement_calibration_unmodeled')).toBe('UNRESOLVED');
      expect(status(voltageInRange, 'measurement_accuracy_bound')).toBe('ELIGIBLE');
      expect(status(voltageLimit, 'measurement_accuracy_bound')).toBe('BLOCKED');
      expect(status(wrongBasis, 'measurement_accuracy_basis_unknown')).toBe('UNRESOLVED');
      expect(status(voltageOutside, 'measurement_accuracy_conditions_applicability_unknown')).toBe(
        'UNRESOLVED',
      );
      captureEngineeringProof('ordinary-fitted-monitor-shunt', {
        publication: source,
        approval,
        record,
        outcomes: {
          scoped,
          exceeded,
          mismatch,
          voltageInRange,
          voltageLimit,
          wrongBasis,
          voltageOutside,
        },
      });
    },
  );
  it('preserves independently worded terminal evidence through structural review and separate engineering verification', async () => {
    const source = `<html><head><script type="application/ld+json">{"@graph":[{"@type":"Organization","name":"Invented Labs","url":"https://example.test"},{"@type":"Product","name":"Bridge Wren","sku":"BW-19","additionalProperty":[{"@type":"PropertyValue","name":"Nominal voltage","value":"24 V"}]}]}</script></head><body><main><h1>Bridge Wren</h1><p>Supply lugs take: 18 to 32 VDC.</p><p>Delivered rail: 12 to 14 VDC.</p><p>Energy traverses: From feed to load; isolated.</p></main></body></html>`;
    const f = await fixture(source, 'Bridge Wren', 'BW-19');
    const document = f.p.document_extractions.find((entry) =>
      entry.blocks.some((block) => block.content === 'Supply lugs take: 18 to 32 VDC.'),
    )!;
    const cite = (wording: string) => {
      const block = document?.blocks.find((entry) => entry.content === wording);
      if (!block) throw Error(`Missing retained fixture text ${wording}`);
      return { document_id: document.id, block_id: block.id, quote: wording };
    };
    const model = cite('Bridge Wren');
    const statement = (label: string, value: string, composition_label: string) => {
      const wording = `${label}: ${value}.`;
      return {
        label,
        value,
        wording,
        citations: [cite(wording)],
        applicability: { relationship: 'text_heading' as const, citation: model },
        mapping: {
          kind: 'component_structure' as const,
          target: 'component_structure' as const,
          composition_label,
        },
      };
    };
    const request = {
      expected_review_snapshot: reviewPackageSnapshot(f.p.review_package),
      actor_label: 'Fictional source reviewer',
      intent: {
        version: 'human-adjudication.v1' as const,
        group_id: 'fictional.terminal-claims',
        replaces_fact_ids: [],
        action: 'add' as const,
        disposition: 'ready' as const,
        rationale: 'Review the exact names of the incoming lugs and the delivered rail.',
        statements: [
          statement('Supply lugs take', '18 to 32 VDC', 'DC input port feed'),
          statement('Delivered rail', '12 to 14 VDC', 'DC output port load'),
          statement(
            'Energy traverses',
            'From feed to load; isolated',
            'DC conversion path forward',
          ),
        ],
      },
    };
    const [incoming] = request.intent.statements;
    await expect(
      f.service.previewHumanAdjudication(f.job.id, {
        ...request,
        intent: {
          ...request.intent,
          statements: [{ ...incoming, wording: '18 to 32 VDC' }],
        },
      }),
    ).rejects.toMatchObject({ status: 400 });
    const preview = await f.service.previewHumanAdjudication(f.job.id, request);
    expect(preview.candidate?.ports).toEqual([
      { id: 'feed', domain: 'dc', direction: 'input', voltage_v: { min: 18, max: 32 } },
      { id: 'load', domain: 'dc', direction: 'output', voltage_v: { min: 12, max: 14 } },
    ]);
    expect(preview.candidate?.power_paths).toEqual([
      {
        id: 'forward',
        capability_id: 'forward',
        from_port: 'feed',
        to_port: 'load',
        isolated: true,
      },
    ]);
    const saved = await f.service.recordHumanAdjudication(f.job.id, request);
    const replay = await f.make().getJob(f.job.id);
    expect(artifactDigest(replay)).toBe(artifactDigest(saved));
    expect(replay.approval).toBeUndefined();
    const prepared = replay.preparation;
    if (prepared?.status !== 'review_ready')
      throw Error('Expected a prepared structural candidate');
    await f.service.submitApproval(f.job.id, {
      schema_version: '1.0',
      artifact_kind: 'approval',
      id: 'approval.fictional.bridge-wren',
      review_package: artifactReference('review_package', prepared.review_package),
      review_package_snapshot: reviewPackageSnapshot(prepared.review_package),
      semantic_snapshot: prepared.review_package.semantic_snapshot,
      reviewer_id: 'fixture.admission-reviewer',
      reviewed_at: '2026-10-14T00:00:00Z',
      decision: 'approved',
      promotion_decisions: {
        approved_fields: ['ports', 'power_paths', 'capabilities'],
        evidence_acknowledged: true,
        product_role: 'dc_dc_converter',
        category: 'converter',
      },
    });
    const destinationRoot = join(f.root, 'canonical');
    await mkdir(destinationRoot);
    const admitted = await f.service.finalizeJob(f.job.id, { destinationRoot, write: true });
    expect(
      admitted.final_result?.write_result.status,
      JSON.stringify(admitted.final_result?.write_result.issues),
    ).toBe('written');
    const verification = await f.service.engineeringVerificationPreview(f.job.id, destinationRoot);
    expect(verification.current).toBe(false);
    await f.service.verifyEngineering(
      f.job.id,
      destinationRoot,
      verification.snapshot,
      'Fictional engineering verifier',
    );
    const verified = await f.service.engineeringVerificationPreview(f.job.id, destinationRoot);
    expect(verified.current).toBe(true);
    expect(verified.record.ports).toEqual(preview.candidate?.ports);
    expect(verified.record.power_paths).toEqual(preview.candidate?.power_paths);
  });

  it('admits reviewed wording only in the source-named recurring battery duty', async () => {
    const nominalRows = [
      ['DC bidirectional power port bank', '21 to 29 VDC'],
      ['Battery discharge service: Port', 'bank'],
      ['Battery discharge service: Terminal voltage', '21 to 29 VDC'],
      ['Battery discharge service: Cell temperature', '0 to 40 °C'],
      ['Battery discharge service: State of charge', '20 to 80 %'],
      ['Battery discharge service: BMS state', 'Requires reported discharge permission'],
      ['Battery discharge service: Continuous current', '30 A'],
      ['Battery recurring discharge duty pulse: Port', 'bank'],
      [
        'Battery recurring discharge duty pulse: Operating envelope',
        'Same as continuous discharge service',
      ],
      ['Battery recurring discharge duty pulse: Maximum current', '50 A'],
      ['Battery recurring discharge duty pulse: Maximum duration', '5 s'],
    ];
    const label = 'Battery recurring discharge duty pulse: Permitted spacing between starts';
    const wording = `${label}: 45 s.`;
    const paragraphs = nominalRows.map(([name, value]) => `<p>${name}: ${value}.</p>`).join('');
    const source = `<html><head><script type="application/ld+json">${JSON.stringify({
      '@graph': [
        { '@type': 'Organization', name: 'Invented Labs', url: 'https://example.test' },
        { '@type': 'Product', name: 'Frost Bank', sku: 'FB-45' },
      ],
    })}</script></head><body><main><h1>Frost Bank</h1>${paragraphs}<p>${wording}</p></main></body></html>`;
    const f = await fixture(source, 'Frost Bank', 'FB-45');
    expect(f.p.bridge.candidate?.component_data.battery_discharge_service).toBeUndefined();
    const document = f.p.document_extractions.find((entry) =>
      entry.blocks.some((block) => block.content === wording),
    )!;
    const cite = (quote: string) => ({
      document_id: document.id,
      block_id: document.blocks.find(({ content }) => content === quote)!.id,
      quote,
    });
    const statement = (label: string, value: string, composition_label: string) => {
      const wording = `${label}: ${value}.`;
      return {
        label,
        value,
        wording,
        citations: [cite(wording)],
        applicability: { relationship: 'text_heading' as const, citation: cite('Frost Bank') },
        mapping: {
          kind: 'component_structure' as const,
          target: 'component_structure' as const,
          composition_label,
        },
      };
    };
    const request = (duty: string) => ({
      expected_review_snapshot: reviewPackageSnapshot(f.p.review_package),
      actor_label: 'Fictional recurring duty source reviewer',
      intent: {
        version: 'human-adjudication.v1' as const,
        group_id: 'fictional.recurring-spacing',
        replaces_fact_ids: [],
        action: 'add' as const,
        disposition: 'ready' as const,
        rationale: 'Compare spacing from the retained exact duty to the recurrence input.',
        statements: [
          ...nominalRows.map(([name, value]) => statement(name, value, name)),
          statement(
            label,
            '45 s',
            `Battery recurring discharge duty ${duty}: Minimum repeat interval`,
          ),
        ],
      },
    });
    const wrong = await f.service.previewHumanAdjudication(f.job.id, request('other'));
    expect(wrong.candidate?.battery_discharge_service).toMatchObject({ continuous_a: 30 });
    expect(wrong.candidate?.battery_discharge_service).not.toHaveProperty('timed');
    const reviewed = await f.service.recordHumanAdjudication(f.job.id, request('pulse'));
    const replay = await f.make().getJob(f.job.id);
    expect(artifactDigest(replay)).toBe(artifactDigest(reviewed));
    expect(replay.approval).toBeUndefined();
    const prepared = replay.preparation;
    if (prepared?.status !== 'review_ready') throw Error('Expected the reviewed candidate');
    expect(prepared.bridge.candidate?.component_data.battery_discharge_service).toHaveProperty(
      'timed.minimum_repeat_interval_s',
      45,
    );
    const approval = {
      schema_version: '1.0' as const,
      artifact_kind: 'approval' as const,
      id: 'approval.fictional.frost-bank',
      review_package: artifactReference('review_package', prepared.review_package),
      review_package_snapshot: reviewPackageSnapshot(prepared.review_package),
      semantic_snapshot: prepared.review_package.semantic_snapshot,
      reviewer_id: 'fixture.admission-reviewer',
      reviewed_at: '2026-10-14T00:00:00Z',
      decision: 'approved' as const,
      promotion_decisions: {
        approved_fields: ['ports', 'battery_discharge_service'],
        evidence_acknowledged: true,
        product_role: 'battery' as const,
        category: 'battery' as const,
      },
    };
    await f.service.submitApproval(f.job.id, approval);
    const destinationRoot = join(f.root, 'canonical');
    await mkdir(destinationRoot);
    const finalization = await f.service.finalizeJob(f.job.id, { destinationRoot, write: true });
    expect(finalization.final_result?.write_result.status).toBe('written');
    const before = await f.service.engineeringVerificationPreview(f.job.id, destinationRoot);
    expect(before.current).toBe(false);
    await f.service.verifyEngineering(
      f.job.id,
      destinationRoot,
      before.snapshot,
      'Fictional battery engineering verifier',
    );
    const after = await f.service.engineeringVerificationPreview(f.job.id, destinationRoot);
    expect(after.current).toBe(true);
    const point = {
      port_id: 'bank',
      cell_temperature_c: 20,
      soc: { min: 0.3, max: 0.7 },
      bms_discharge_permission: 'confirmed' as const,
      nominal_bank_voltage_v: 24,
      maximum_feeder_drop_v: 0.5,
      series_count: 1,
      active_strings: 1,
      timed: { duration_s: 5, minimum_repeat_interval_s: 45 },
    };
    const duty = missionBatteryLimit(after.record, point);
    expect(missionBatteryLimit(before.record, point).status).toBe('unresolved');
    expect(duty).toMatchObject({ status: 'satisfied', maximum_bus_w: 1025 });
    captureEngineeringProof('ic1-reviewed-recurring-discharge', {
      publication: source,
      prepared: prepared.preparation_revision,
      approval,
      write_status: finalization.final_result?.write_result.status,
      verification: after.record.engineering_verification_history,
      point,
      duty,
    });
    // The fixture runs multiple durable reconstructions over the exact source
    // and separately writes and verifies the candidate. Full-suite worker
    // contention can exceed the default timeout for an individual test.
  }, 30_000);

  it('fails the separately invoked retained-byte replay on tampered or missing private snapshots', async () => {
    const f = await fixture();
    const capture = f.p.captures.find((c) => c.disposition === 'authoritative')!;
    const snapshots = new LocalSnapshotStore(join(f.root, 'snapshots'));
    expect((await replaySourceCaptureSnapshot(capture, snapshots)).status).toBe('replayed');
    const path = snapshots.resolveSnapshotPath(capture.snapshot!.reference);
    await writeFile(path, 'controlled test tamper');
    expect((await replaySourceCaptureSnapshot(capture, snapshots)).status).toBe('failed');
    expect(
      (
        await replaySourceCaptureSnapshot(
          capture,
          new LocalSnapshotStore(join(f.root, 'missing-snapshots')),
        )
      ).status,
    ).toBe('failed');
  });
  it('atomically composes conditional battery members with original units and separate unknown discharge location', async () => {
    const source =
      '<html><head><script type="application/ld+json">{"@graph":[{"@type":"Organization","name":"Invented Labs","url":"https://example.test"},{"@type":"Product","name":"Invented Bank","sku":"BANK-X"}]}</script></head><body><main><h1>Invented Bank</h1><section><h2>Technical Specifications &amp; Dimensions</h2><table><tr><th colspan="2">General</th></tr><tr><td>Battery / cell charge range</td><td>0°C to 40°C / 32°F to 104°F after heating</td></tr><tr><td>Discharge temperature range</td><td>-20°C to 50°C / -4°F to 122°F</td></tr><tr><td>Series connections</td><td>Max 2 batteries in series, up to 48V</td></tr><tr><td>Bank matching</td><td>Use matched batteries of the same model, age, capacity, and state of charge</td></tr></table></section></main></body></html>';
    const f = await fixture(source, 'BANK-X', 'BANK-X');
    const rows = suggestEngineeringProfileSources(
      f.p.intake,
      f.p.document_extractions,
      f.p.qualified_facts,
    ).filter(
      (s) =>
        s.statement.mapping?.kind === 'engineering_profile_fact' &&
        s.statement.mapping.quantity.startsWith('battery_'),
    );
    expect(rows).toHaveLength(3);
    const request = {
      expected_review_snapshot: reviewPackageSnapshot(f.p.review_package),
      actor_label: 'CONTROLLED TEST AUTHOR',
      intent: {
        version: 'human-adjudication.v1' as const,
        group_id: 'synthetic.battery',
        replaces_fact_ids: rows.flatMap((r) => r.replaces_fact_ids ?? []),
        action: 'split' as const,
        disposition: 'ready' as const,
        rationale: 'Controlled test source-condition review',
        statements: rows.map((r) => r.statement),
      },
    };
    const preview = await f.service.previewHumanAdjudication(f.job.id, request);
    expect(preview.candidate?.engineering_profile).toMatchObject({
      battery_operating: {
        version: 'battery-operating.v1',
        charge_range: {
          min_c: 0,
          max_c: 40,
          measurement_point: 'battery_cell',
          prerequisite: 'after_heating',
        },
        discharge_range: { measurement_point: 'unknown' },
        series_permission: { max_count: 2, requires_matched_bank: true },
      },
    });
    const saved = await f.service.recordHumanAdjudication(f.job.id, request);
    expect(artifactDigest(await f.make().getJob(f.job.id))).toBe(artifactDigest(saved));
  });
  it('previews a missed typed fact without writing a human event; saves and replays an explicit controlled action', async () => {
    const f = await fixture();
    const correction = intent(f.p);
    const request = {
      expected_review_snapshot: reviewPackageSnapshot(f.p.review_package),
      actor_label: 'CONTROLLED TEST AUTHOR',
      intent: correction,
    };
    const preview = await f.service.previewHumanAdjudication(f.job.id, request);
    expect(preview.candidate?.engineering_profile, JSON.stringify(preview)).toMatchObject({
      pv: { voc_v: { value: 26, unit: 'V' } },
    });
    expect((await f.make().getJob(f.job.id)).human_adjudications).toBeUndefined();
    const saved = await f.service.recordHumanAdjudication(f.job.id, request);
    const replay = await f.make().getJob(f.job.id);
    expect(artifactDigest(replay)).toBe(artifactDigest(saved));
    expect(replay.approval).toBeUndefined();
    expect(replay.preparation?.status).toBe('review_ready');
    const profile =
      replay.preparation?.status === 'review_ready'
        ? replay.preparation.bridge.candidate?.component_data.engineering_profile
        : undefined;
    expect(JSON.stringify(profile)).toContain('coefficient domain is unknown');
    await expect(f.service.recordHumanAdjudication(f.job.id, request)).rejects.toMatchObject({
      status: 409,
    });
  });
  it('refuses cropped context, wrong quantity, sibling identity and unconditional projections', async () => {
    const f = await fixture();
    const original = intent(f.p);
    const variants = [
      (s: (typeof original.statements)[number]) => ({
        ...s,
        citations: [{ ...s.citations[0], quote: s.wording }],
      }),
      (s: (typeof original.statements)[number]) => ({
        ...s,
        mapping: {
          kind: 'engineering_profile_fact' as const,
          target: 'engineering_profile' as const,
          quantity: 'pmax_w' as const,
        },
      }),
      (s: (typeof original.statements)[number]) => ({
        ...s,
        applicability: {
          relationship: 'source_record' as const,
          citation: { ...s.citations[0], quote: s.citations[0].quote.replace('NP-12', 'NP-24') },
        },
      }),
      (s: (typeof original.statements)[number]) => ({
        ...s,
        mapping: { kind: 'scalar' as const, target: 'electrical.nominal_voltage_v' },
      }),
    ];
    for (const mutate of variants)
      await expect(
        f.service.previewHumanAdjudication(f.job.id, {
          expected_review_snapshot: reviewPackageSnapshot(f.p.review_package),
          actor_label: 'CONTROLLED TEST AUTHOR',
          intent: { ...original, statements: [mutate(original.statements[0])] },
        }),
      ).rejects.toMatchObject({ status: 400 });
  });
  it('exposes a literal shared native model column without guessing retail aliases or neighboring values', async () => {
    const table =
      '<html><body><h1>Invented controller manual</h1><table><tr><th></th><th>MPPT-X</th><th>MPPT-Y</th></tr><tr><td>Maximum PV open circuit voltage</td><td>90V</td><td>160V</td></tr><tr><td>Battery voltage</td><td colspan="2">24V</td></tr><tr><td colspan="3">All specifications require review at the declared temperature.</td></tr></table></body></html>';
    const f = await fixture(table, 'MPPT-Y', undefined);
    expect(
      f.p.qualified_facts.find((v) => v.metadata.source_label === 'Maximum PV open circuit voltage')
        ?.metadata.raw_value,
    ).toBe('160V');
    const suggestions = suggestEngineeringProfileSources(f.p.intake, f.p.document_extractions);
    expect(
      suggestions.find(
        (s) =>
          s.statement.mapping?.kind === 'engineering_profile_fact' &&
          s.statement.mapping.quantity === 'pv_absolute_voc_v',
      )?.statement.value,
    ).toBe('160V');
    const bad = await fixture(table.replace('colspan="2"', 'colspan="3"'), 'MPPT-Y', undefined);
    expect(bad.p.qualified_facts).toHaveLength(0);
    const alias = await fixture(table, 'Invented MPPT-Y', undefined);
    expect(alias.p.qualified_facts).toHaveLength(0);
  });
});
