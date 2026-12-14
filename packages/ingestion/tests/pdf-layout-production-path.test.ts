import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { describe, it, expect } from 'vitest';
import {
  buildPortableEngineeringEnvelope,
  replayEngineeringEnvelope,
} from '@expedition/engineering-core/engineering-envelope-replay';
import type { EngineeringProfile } from '@expedition/engineering-core/engineering-profile';
import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import { missionBatteryLimit } from '../../engineering-core/src/mission-storage.js';
import { verifySyntheticRecord } from '../../engineering-core/tests/fixtures/verification.js';
import {
  prepareProductionIngestReview,
  buildProductionSemanticProposals,
  buildDocumentExtractionArtifact,
  buildProductionProductCandidate,
  extractPdfDocument,
  qualifyDocumentExtraction,
  reconcileQualifiedFactsForWholeIntake,
  replaySemanticAssertion,
  artifactReference,
  finalizeProductionIngest,
  reviewPackageSnapshot,
  type ProductionApproval,
} from '../src/index.js';
import { layoutPdfSource } from './fixtures/layout-pdf.js';

type Revision = Parameters<typeof prepareProductionIngestReview>[0]['preparation_revision'];
const prepare = (options: Parameters<typeof layoutPdfSource>[0] = {}, revision?: Revision | true) =>
  prepareProductionIngestReview({
    preparation_revision: revision === true ? 'manufacturer-reconciliation.v1' : revision,
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'layout.fixture',
      manufacturer: 'Independent Example',
      product_model: 'EX-42',
      manufacturer_part_number: 'ORDER-42',
      official_product_uri: 'https://example.test/product',
    },
    adapter: {
      async capture(request) {
        if (request.uri.endsWith('.pdf'))
          return { status: 'success' as const, issues: [], source: layoutPdfSource(options) };
        const html =
          '<html><body><script type="application/ld+json">{"@type":"Organization","name":"Independent Example","url":"https://example.test/"}</script><main><h1>EX-42</h1><a href="https://example.test/layout.pdf">Specifications</a></main></body></html>';
        const bytes = new TextEncoder().encode(html);
        return {
          status: 'success' as const,
          issues: [],
          source: {
            requested_uri: request.uri,
            final_uri: request.uri,
            media_type: 'text/html',
            response_status: 200,
            retrieved_at: '2026-10-07T00:00:00.000Z',
            body: { bytes, text: html },
            content_hash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
          },
        };
      },
    },
    policy: { max_captured_candidates: 1, now: () => '2026-10-07T00:00:00.000Z' },
  });

async function prepareHtmlProduct(
  model: string,
  code: string,
  rows: readonly (readonly [string, string])[],
  manufacturer = 'Fictional Panels',
) {
  const uri = 'https://panels.example.test/specification';
  const data = {
    '@type': 'Product',
    name: model,
    model,
    sku: code,
    mpn: code,
    additionalProperty: rows.map(([name, value]) => ({ '@type': 'PropertyValue', name, value })),
  };
  const text = `<html><body><main><h1>${model}</h1></main>
    <script type="application/ld+json">${JSON.stringify(data)}</script>
    <script type="application/ld+json">${JSON.stringify({ '@type': 'Organization', name: manufacturer, url: 'https://panels.example.test/' })}</script></body></html>`;
  const bytes = new TextEncoder().encode(text);
  const prepared = await prepareProductionIngestReview({
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: `fixture.${code.toLowerCase()}`,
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
            retrieved_at: '2026-10-07T00:00:00.000Z',
            response_status: 200,
            body: { bytes, text },
            content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
          },
        };
      },
    },
    policy: { max_captured_candidates: 0, now: () => '2026-10-07T00:00:00.000Z' },
  });
  if (prepared.status !== 'review_ready') throw Error('not ready');
  return prepared;
}

describe('independent PDF layout production mechanisms', () => {
  it('retains the uniquely matching input axis as held evidence without assigning a load fraction', async () => {
    const current = await prepare({ derating: 'matched' }, 'review-readiness.v1');
    const mismatch = await prepare({ derating: 'different-endpoint' }, 'review-readiness.v1');
    const accepted = await prepare({ derating: 'matched' }, 'qualification-automation.v2');
    const rating = (result: typeof current) =>
      result.qualified_facts.find((fact) => fact.metadata.source_label === 'RATED POWER');
    const axis = rating(current);
    expect(axis?.qualifier_version).toContain('pdf-input-derating-axis.v1');
    expect(axis?.evidence).toContainEqual(
      expect.objectContaining({
        text: '21.6',
        locator: expect.objectContaining({ page: 2 }),
        context: expect.objectContaining({ kind: 'unresolved' }),
      }),
    );
    for (const result of [mismatch, accepted]) {
      expect(rating(result)?.metadata.raw_value).toBe('120W');
      expect(rating(result)?.evidence?.some((evidence) => evidence.text === '21.6')).toBe(false);
    }
    if (current.status !== 'review_ready') throw Error('not ready');
    expect(
      current.proposals.some(
        (proposal) =>
          proposal.fact_refs?.some((ref) => ref.reference === axis?.id) &&
          proposal.disposition === 'mapped',
      ),
    ).toBe(false);
  });

  it('binds the STC footer only to covered reference rows and preserves prior revision behavior', async () => {
    const current = await prepare({ pvReference: 'matched' }, 'review-readiness.v1');
    const separate = await prepare({ pvReference: 'separate-block' }, 'review-readiness.v1');
    const accepted = await prepare({ pvReference: 'matched' }, 'qualification-automation.v2');
    const voc = (result: typeof current) =>
      result.qualified_facts.find(
        (fact) => fact.metadata.source_label === 'Voltage Open Circuit Voc(V)',
      );
    expect(voc(current)?.qualifier_version).toContain('pdf-pv-reference-context.v1');
    expect(voc(current)?.evidence).toContainEqual(
      expect.objectContaining({
        text: expect.stringMatching(/^STC: .*25°C module temperature/),
        locator: expect.objectContaining({ page: 1 }),
      }),
    );
    const coefficient = current.qualified_facts.find(
      (fact) => fact.metadata.source_label === 'Temperature Coefficient Of Voc',
    );
    expect(coefficient?.metadata.raw_value).toBe('-0.36%/K');
    expect(coefficient?.evidence?.some((evidence) => evidence.text?.startsWith('STC:'))).toBe(
      false,
    );
    for (const result of [separate, accepted]) {
      expect(voc(result)?.metadata.raw_value).toBe('24.34V');
      expect(voc(result)?.evidence?.some((evidence) => evidence.text?.startsWith('STC:'))).toBe(
        false,
      );
    }
  });
  it('composes source-owned reference values and requires approval for isolated canonical admission', async () => {
    const prepared = await prepare({ pvReference: 'matched' });
    if (prepared.status !== 'review_ready') throw Error('not ready');
    const archived = await prepare({ pvReference: 'matched' }, 'review-readiness.v1');
    const outside = await prepare({ pvReference: 'separate-block' });
    expect(
      archived.status === 'review_ready' &&
        archived.bridge.candidate?.component_data.engineering_profile,
    ).toBeFalsy();
    expect(
      outside.status === 'review_ready' &&
        outside.bridge.candidate?.component_data.engineering_profile,
    ).toBeFalsy();
    expect(prepared.bridge.candidate?.component_data.engineering_profile).toMatchObject({
      pv: {
        voc_v: { value: 24.34, unit: 'V' },
        pmax_w: { value: 200, unit: 'W' },
        reference_cell_c: { value: 25, unit: 'degC' },
        irradiance_w_m2: { value: 1000, unit: 'W/m2' },
        spectrum: { value: 'AM1.5G' },
      },
    });
    expect(prepared.bridge.candidate?.component_data.engineering_profile).not.toHaveProperty(
      'pv.coefficients',
    );
    const approval: ProductionApproval = {
      schema_version: '1.0',
      artifact_kind: 'approval',
      id: 'approval.pv-reference',
      review_package: artifactReference('review_package', prepared.review_package),
      review_package_snapshot: reviewPackageSnapshot(prepared.review_package),
      semantic_snapshot: prepared.review_package.semantic_snapshot,
      reviewer_id: 'reviewer.synthetic',
      decision: 'approved',
      reviewed_at: '2026-10-08T00:00:00.000Z',
      promotion_decisions: {
        approved_fields: ['engineering_profile'],
        evidence_acknowledged: true,
        product_role: 'other',
        category: 'solar_panel',
      },
    };
    const destinationRoot = await mkdtemp(join(tmpdir(), 'expedition-pv-reference-'));
    try {
      await expect(
        finalizeProductionIngest(
          prepared,
          { ...approval, semantic_snapshot: 'sha256:' + '0'.repeat(64) },
          { destinationRoot, write: true },
        ),
      ).rejects.toThrow();
      const result = await finalizeProductionIngest(prepared, approval, {
        destinationRoot,
        write: true,
      });
      expect(result.promotion.result).toMatchObject({ status: 'success' });
      expect(result.write_result.status).toBe('written');
      const written = parseYaml(await readFile(result.write_result.path!, 'utf8'));
      expect(written.verification_status).toBe('unverified');
      expect(written.engineering_profile).toEqual(
        prepared.bridge.candidate?.component_data.engineering_profile,
      );
      const sameMeaning = await prepareHtmlProduct('Glint Module', 'GL-12', [
        [
          'Isc (A) (Standard Test Conditions: AM1.5G spectrum; 25 °C cell temperature; 1000 W/m² irradiance)',
          '11.2 A',
        ],
      ]);
      expect(
        sameMeaning.bridge.candidate?.component_data.engineering_profile,
        JSON.stringify({
          facts: sameMeaning.qualified_facts.map((fact) => fact.metadata),
          proposals: sameMeaning.proposals,
          diagnostics: sameMeaning.bridge.non_projected,
        }),
      ).toMatchObject({
        pv: {
          isc_a: { value: 11.2, unit: 'A' },
          reference_cell_c: { value: 25 },
          irradiance_w_m2: { value: 1000 },
          spectrum: { value: 'AM1.5G' },
        },
      });
      const controller = await prepareHtmlProduct('Glint Regulator', 'GL-22', [
        ['PV Tracker primary: Input terminals', 'pv-in'],
        ['Tracker primary: Maximum short-circuit current', '15 A'],
      ]);
      const controllerApproval: ProductionApproval = {
        ...approval,
        id: 'approval.pv-tracker',
        review_package: artifactReference('review_package', controller.review_package),
        review_package_snapshot: reviewPackageSnapshot(controller.review_package),
        semantic_snapshot: controller.review_package.semantic_snapshot,
        promotion_decisions: {
          ...approval.promotion_decisions!,
          product_role: 'solar_charge_controller',
          category: 'solar_charge_controller',
        },
      };
      const admittedController = await finalizeProductionIngest(controller, controllerApproval, {
        destinationRoot,
        write: true,
      });
      expect(admittedController.write_result.status).toBe('written');
      const controllerProfile = parseYaml(
        await readFile(admittedController.write_result.path!, 'utf8'),
      ).engineering_profile as EngineeringProfile;
      const moduleProfile = written.engineering_profile as EngineeringProfile;
      const string = {
        id: 'first-string',
        tracker_id: 'primary',
        terminal_id: 'pv-in',
        module_id: moduleProfile.component_id,
        series_count: 1,
      };
      const evaluate = (twoStrings: boolean) => {
        const receipt = buildPortableEngineeringEnvelope({
          schema_version: 'engineering-envelope-input.v1',
          profiles: [moduleProfile, controllerProfile],
          pv: {
            controller_id: controllerProfile.component_id,
            strings: twoStrings ? [string, { ...string, id: 'second-string' }] : [string],
            current_upper_factors: {
              isc: 1.1,
              imp: 1.1,
              rationale: 'Fictional installed exposure bound for this test.',
            },
          },
        });
        expect(replayEngineeringEnvelope(receipt)).toEqual(receipt);
        return receipt.result.checks.find((check) => check.code === 'pv_short_circuit_current');
      };
      expect(evaluate(false)).toMatchObject({
        status: 'ELIGIBLE',
        actual: expect.closeTo(12.32),
        limit: 15,
      });
      expect(evaluate(true)).toMatchObject({
        status: 'BLOCKED',
        actual: expect.closeTo(24.64),
        limit: 15,
      });
    } finally {
      await rm(destinationRoot, { recursive: true });
    }
  });
  it('binds separate published discharge conditions to the exact battery port and dispatch consumer', async () => {
    const rows = [
      ['DC bidirectional power port battery', '21 to 29 VDC'],
      ['Battery discharge service: Port', 'battery'],
      ['Battery discharge service: Terminal voltage', '21 to 29 VDC'],
      ['Battery discharge service: Cell temperature', '-10 to 55 °C'],
      ['Battery discharge service: State of charge', '20 to 100 %'],
      ['Battery discharge service: BMS state', 'Permits discharge'],
      ['Battery discharge service: Continuous current', '95 A'],
      ['Battery discharge service: Timed current', '126 A for 10 s; minimum repeat interval 60 s'],
    ] as const;
    const prepared = await prepareHtmlProduct('Willow Battery', 'WB-42', rows, 'Fixture');
    const incomplete = await prepareHtmlProduct(
      'Willow Battery',
      'WB-42',
      rows.filter(([name]) => !name.includes('State of charge')),
      'Fixture',
    );
    expect(incomplete.bridge.candidate?.component_data).toHaveProperty('ports');
    expect(incomplete.bridge.candidate?.component_data).not.toHaveProperty(
      'battery_discharge_service',
    );
    const approval: ProductionApproval = {
      schema_version: '1.0',
      artifact_kind: 'approval',
      id: 'approval.discharge-service',
      review_package: artifactReference('review_package', prepared.review_package),
      review_package_snapshot: reviewPackageSnapshot(prepared.review_package),
      semantic_snapshot: prepared.review_package.semantic_snapshot,
      reviewer_id: 'reviewer.synthetic',
      decision: 'approved',
      reviewed_at: '2026-10-08T00:00:00.000Z',
      promotion_decisions: {
        approved_fields: ['ports', 'battery_discharge_service'],
        evidence_acknowledged: true,
        product_role: 'battery',
        category: 'battery',
      },
    };
    const destinationRoot = await mkdtemp(join(tmpdir(), 'expedition-discharge-service-'));
    try {
      const isolated = await finalizeProductionIngest(prepared, approval, {
        destinationRoot,
        write: true,
      });
      expect(isolated.promotion.result).toMatchObject({ status: 'success' });
      expect(isolated.write_result.status).toBe('written');
      const record = parseYaml(
        await readFile(isolated.write_result.path!, 'utf8'),
      ) as ComponentLibraryRecord;
      const premises = {
        port_id: 'battery',
        cell_temperature_c: 20,
        soc: { min: 0.3, max: 0.8 },
        nominal_bank_voltage_v: 24,
        maximum_feeder_drop_v: 0.5,
        series_count: 1,
        active_strings: 1,
      };
      expect(missionBatteryLimit(record, premises).status).toBe('unresolved');
      const verified = verifySyntheticRecord({
        ...record,
        verification_status: 'verified',
      }) as ComponentLibraryRecord;
      expect(missionBatteryLimit(verified, premises)).toMatchObject({
        status: 'satisfied',
        maximum_bus_w: 1947.5,
        member_a: 95,
      });
      expect(
        missionBatteryLimit(verified, {
          ...premises,
          timed: { duration_s: 10, minimum_repeat_interval_s: 60 },
        }),
      ).toMatchObject({ status: 'satisfied', maximum_bus_w: 2583, member_a: 126 });
      expect(
        missionBatteryLimit(verified, {
          ...premises,
          timed: { duration_s: 11, minimum_repeat_interval_s: 60 },
        }).status,
      ).toBe('blocked');
      expect(missionBatteryLimit(verified, { ...premises, cell_temperature_c: 65 }).status).toBe(
        'blocked',
      );
    } finally {
      await rm(destinationRoot, { recursive: true });
    }
  });
  it('composes only published paths whose exact port domains and directions agree', async () => {
    const prepareConverter = (output: string) =>
      prepareHtmlProduct('Willow Converter', 'WC-11', [
        ['DC input port supply', '18 to 34 VDC'],
        [output, output.startsWith('DC') ? '11 to 15 VDC' : '108 to 132 VAC'],
        ['DC conversion path regulated', 'From supply to load; isolated'],
      ]);
    const compatible = await prepareConverter('DC output port load');
    const incompatible = await prepareConverter('AC output port load');
    expect(compatible.bridge.candidate?.component_data).toMatchObject({
      capabilities: [
        { id: 'regulated', type: 'dc_to_dc_conversion', port_ids: ['load', 'supply'] },
      ],
      power_paths: [{ id: 'regulated', from_port: 'supply', to_port: 'load', isolated: true }],
      ports: [
        { id: 'load', voltage_v: { min: 11, max: 15 } },
        { id: 'supply', voltage_v: { min: 18, max: 34 } },
      ],
    });
    expect(incompatible.bridge.candidate?.component_data).toHaveProperty('ports');
    expect(incompatible.bridge.candidate?.component_data).not.toHaveProperty('power_paths');
  });
  it('composes terminal, switch, monitoring, part, setting and protection scopes independently', async () => {
    const rows = [
      ['DC input port feed', '20 to 58 VDC'],
      ['DC output port branch', '20 to 58 VDC'],
      ['Connection point feed-stud on port feed', 'Field conductor terminal'],
      ['Connection point branch-stud on port branch', 'Field conductor terminal'],
      ['Connection point branch-stud tightening torque', '4 to 5 N·m'],
      ['Conductive contact delivery', 'Connection point feed-stud to connection point branch-stud'],
      ['Switch controlled contacts', 'delivery'],
      ['Switch position run', 'delivery'],
      ['Switch position open', 'none'],
      ['Communication interface status', 'Present'],
      ['Required mounting hardware frame-clamp', '2 required'],
      ['Installation setting display-mode', 'Choices: normal, dim'],
      ['Integral source protection branch: Working voltage', '58 VDC'],
      ['Integral source protection branch: Maximum fault current', '700 A'],
      ['Integral source protection branch: Maximum clearing time', '0.018 s'],
      ['Integral source protection branch: Minimum protected conductor ampacity', '45 A'],
      ['Integral source protection branch: Maximum DC time constant', '0.7 ms'],
    ] as const;
    const complete = await prepareHtmlProduct('Willow Switchboard', 'WS-25', rows, 'Fixture');
    const held = await prepareHtmlProduct(
      'Willow Switchboard',
      'WS-25',
      rows.filter(([name]) => !name.includes('time constant')),
      'Fixture',
    );
    expect(complete.bridge.candidate?.component_data).toMatchObject({
      connection_points: [
        {
          id: 'branch-stud',
          port_id: 'branch',
          termination_rating: { torque_nm: { min: 4, max: 5 } },
        },
        { id: 'feed-stud', port_id: 'feed' },
      ],
      switching: {
        controlled_relationship_ids: ['delivery'],
        configurations: [
          { id: 'open', active_relationship_ids: [] },
          { id: 'run', active_relationship_ids: ['delivery'] },
        ],
      },
      interaction_endpoints: [{ id: 'status', kind: 'communication' }],
      installation_requirements: {
        required_parts: [{ id: 'frame-clamp', kind: 'mounting_hardware', quantity: 2 }],
        settings: [{ id: 'display-mode', setting: { kind: 'choice', values: ['normal', 'dim'] } }],
      },
      integral_source_protection: [
        {
          port_id: 'branch',
          domain: 'dc',
          maximum_fault_a: 700,
          maximum_clearing_s: 0.018,
          dc_time_constant_max_ms: 0.7,
        },
      ],
    });
    expect(complete.bridge.candidate?.component_data).not.toHaveProperty(
      'connection_points.1.termination_rating',
    );
    expect(held.bridge.candidate?.component_data).toHaveProperty('switching');
    expect(held.bridge.candidate?.component_data).not.toHaveProperty('integral_source_protection');
  });
  it('retains the distinct real-power, apparent-power and RMS limits of an AC service', async () => {
    const product = await prepareHtmlProduct(
      'Willow Generator',
      'WG-32',
      [
        ['AC output port generator', '110 to 125 VAC'],
        ['Single-phase AC service: Equipment role', 'Generator'],
        ['Single-phase AC service: Waveform', 'Pure sine wave'],
        ['Single-phase AC service: Voltage range', '110 to 125 VAC'],
        ['Single-phase AC service: Frequency range', '59 to 61 Hz'],
        ['Single-phase AC service: Ambient temperature', '0 to 40 °C'],
        ['Single-phase AC service: Continuous real power', '840 W'],
        ['Single-phase AC service: Continuous apparent power', '1020 VA'],
        ['Single-phase AC service: Continuous RMS current', '8 A'],
        ['Single-phase AC service: Output port', 'generator'],
      ],
      'Fixture',
    );
    expect(product.bridge.candidate?.component_data.ac_equipment).toMatchObject({
      ports: { output: 'generator' },
      waveform: 'sinusoidal',
      continuous: { real_w: 840, apparent_va: 1020, rms_a: 8 },
      voltage_v: { min: 110, max: 125 },
      frequency_hz: { min: 59, max: 61 },
    });
    expect(product.bridge.candidate?.component_data.ac_equipment).not.toHaveProperty(
      'bond_relationship_id',
    );
  });
  it('retains complete page structure within shared budgets and holds cross-page applicability', async () => {
    const r = await prepare({ method: 'aligned', secondPage: true });
    if (r.status !== 'review_ready') throw Error('not ready');
    const pdf = r.document_extractions.find((extraction) => extraction.extractor === 'pdfjs')!;
    const source = layoutPdfSource({ method: 'aligned', secondPage: true });
    const full = await extractPdfDocument(source);
    const raw = full.blocks.filter((block) => block.kind === 'text_block');
    const pageOne = full.blocks.filter(
      (block) => block.kind === 'structured' && block.locator.page === 1,
    );
    expect(pageOne).toHaveLength(1);
    const max_total_text_code_units = [...raw, ...pageOne].reduce(
      (sum, block) => sum + block.text.length,
      0,
    );
    const partial = await extractPdfDocument(source, {
      max_total_text_code_units,
      retain_partial_structure: true,
    });
    const archived = await extractPdfDocument(source, { max_total_text_code_units });
    expect(partial.status).toBe('partially_extracted');
    expect(archived.blocks).toEqual(raw);
    expect(partial.blocks).toEqual([...raw, ...pageOne]);
    expect(
      raw.some((block) => block.locator.page === 2 && /forced ventilation/.test(block.text)),
    ).toBe(true);
    const extraction = buildDocumentExtractionArtifact(partial, pdf.source_capture, {
      source_acquisition: pdf.source_acquisition,
      acquisition_candidate_id: pdf.acquisition_candidate_id,
    });
    const qualification = qualifyDocumentExtraction(extraction, { product_model: 'EX-42' });
    expect(qualification.completeness).toBe('partial');
    expect(qualification.facts.length).toBeGreaterThan(0);
    expect(
      qualification.facts.every((fact) =>
        fact.evidence?.some((evidence) => evidence.context?.kind === 'unresolved'),
      ),
    ).toBe(true);
    const facts = qualification.facts;
    const source_acquisitions = r.source_acquisitions;
    const reconciliation = reconcileQualifiedFactsForWholeIntake({ facts, source_acquisitions });
    const proposals = buildProductionSemanticProposals({
      facts,
      source_acquisitions,
      reconciliation,
    });
    const bridge = buildProductionProductCandidate({
      intake: r.intake,
      captures: r.captures,
      source_acquisitions,
      reconciliation,
      facts,
      proposals,
    });
    expect(bridge.projected_proposal_ids).toEqual([]);
    expect(bridge.candidate).toBeUndefined();
  });
  it('repeats extraction, qualification, F, proposals and projection deterministically', async () => {
    const first = await prepare({ method: 'painted' });
    const second = await prepare({ method: 'painted' });
    if (first.status !== 'review_ready' || second.status !== 'review_ready')
      throw Error('not ready');
    expect(first.document_extractions).toEqual(second.document_extractions);
    expect(first.qualified_facts).toEqual(second.qualified_facts);
    expect(first.reconciliation).toEqual(second.reconciliation);
    expect(first.proposals).toEqual(second.proposals);
    expect(first.bridge).toEqual(second.bridge);
  });
  it('owns a wrapped summary row under the printed requested model and holds its restrictions', async () => {
    const result = await prepare({ segmentedSummary: true });
    if (result.status !== 'review_ready') throw Error('not ready');
    const output = result.qualified_facts.find(
      (fact) => fact.metadata.source_label === 'DC output voltage',
    );
    expect(output?.metadata.raw_value).toBe('24 VDC');
    expect(output?.metadata.applicability.value).toBe('EX-42');
    expect(output?.metadata.alternative_interpretations).toContain(
      'Review the specification summary against scope and restrictions in the full publication.',
    );
    expect(result.bridge.projected_proposal_ids).toEqual([]);
    const wrong = await prepare({ segmentedSummary: true, missingIdentity: true });
    expect(wrong.qualified_facts).toEqual([]);
  });
  it.each(['aligned', 'painted', 'ruled'] as const)(
    'extracts %s structure through F and candidate projection',
    async (method) => {
      const r = await prepare({ method });
      if (r.status !== 'review_ready') throw Error('not ready');
      expect(r.qualified_facts.map((f) => [f.metadata.source_label, f.metadata.raw_value])).toEqual(
        expect.arrayContaining([
          ['DC output voltage', '24 VDC'],
          ['Continuous DC power', '400 W'],
          ['Weight', '2 kg'],
        ]),
      );
      expect(
        r.qualified_facts.every((f) =>
          f.evidence?.some((e) => e.context?.kind === 'qualification_provenance'),
        ),
      ).toBe(true);
      expect(r.reconciliation.groups).toHaveLength(3);
      expect(r.bridge.projected_proposal_ids).toHaveLength(3);
      expect(r.bridge.candidate).toBeDefined();
      const input = {
        facts: r.qualified_facts,
        source_acquisitions: r.source_acquisitions,
        reconciliation: r.reconciliation,
      };
      const old = buildProductionSemanticProposals(input, 'semantic-assertions.v6');
      expect(
        old
          .filter((p) => p.semantic_assertions)
          .every((p) => p.provenance.rule_version === 'production-semantic-bridge.v11'),
      ).toBe(true);
      expect(old.some((p) => p.semantic_assertions)).toBe(true);
      expect(buildProductionSemanticProposals(input, 'semantic-assertions.v6')).toEqual(old);
      for (const p of old)
        for (const assertion of p.semantic_assertions ?? []) {
          const source = input.facts.find((f) =>
            p.fact_refs?.some((ref) => ref.reference === f.id),
          )!;
          expect(replaySemanticAssertion(source, input.facts, assertion)).toEqual(assertion);
        }
    },
  );
  it('does not borrow a sibling model value', async () => {
    const r = await prepare({ sibling: true });
    if (r.status !== 'review_ready') throw Error('not ready');
    expect(
      r.qualified_facts.find((f) => f.metadata.source_label === 'DC output voltage')?.metadata
        .raw_value,
    ).toBe('48 VDC');
  });
  it('does not let an open-table seam override a printed multivariant axis', async () => {
    const current = await prepare({ familyRules: true });
    const archived = await prepare({ familyRules: true }, true);
    const output = (r: typeof current) =>
      r.qualified_facts
        .filter((f) => f.metadata.source_label === 'DC output voltage')
        .map((f) => f.metadata.raw_value);
    expect(output(archived)).toEqual(expect.arrayContaining(['24 VDC', '24 VDC 12 VDC']));
    expect(output(current)).toEqual(['24 VDC']);
    expect(
      current.document_extractions.some((d) =>
        d.blocks.some((b) => b.kind === 'text_block' && b.content === '12 VDC'),
      ),
    ).toBe(true);
  });
  it('versions generic meanings only after production recovers their source rows', async () => {
    const r = await prepare({ quantities: true });
    if (r.status !== 'review_ready') throw Error('not ready');
    expect(r.qualified_facts).toHaveLength(3);
    expect(r.bridge.projected_proposal_ids).toHaveLength(3);
    const input = {
      facts: r.qualified_facts,
      source_acquisitions: r.source_acquisitions,
      reconciliation: r.reconciliation,
    };
    const old = buildProductionSemanticProposals(input, 'semantic-assertions.v6');
    expect(old.filter((p) => p.disposition === 'mapped')).toHaveLength(0);
    expect(
      r.proposals
        .filter((p) => p.semantic_assertions)
        .every((p) => p.provenance.rule_version === 'production-semantic-bridge.v13'),
    ).toBe(true);
    expect(
      r.proposals
        .flatMap((p) => p.semantic_assertions ?? [])
        .every((a) => a.qualifiers.source_conditions?.length),
    ).toBe(true);
  });
  it.each([
    { duplicate: true },
    { missingIdentity: true },
    { crossing: true },
    { displaced: true },
  ])('withholds conflicting/incomplete layout %s', async (options) => {
    const r = await prepare(options);
    if (r.status !== 'review_ready') throw Error('not ready');
    expect(r.qualified_facts).toEqual([]);
    expect(r.bridge.projected_proposal_ids).toEqual([]);
  });
  it('joins source-bounded label fragments', async () => {
    const r = await prepare({ method: 'ruled', fragments: true });
    if (r.status !== 'review_ready') throw Error('not ready');
    expect(
      r.qualified_facts
        .find((f) => f.metadata.source_label === 'DC output voltage')
        ?.evidence?.filter((e) => e.role === 'label'),
    ).toHaveLength(2);
  });
  it('preserves the complete wrapped painted label', async () => {
    const r = await prepare({ method: 'painted', wrapped: true });
    if (r.status !== 'review_ready') throw Error('not ready');
    expect(
      r.qualified_facts
        .find((f) => f.metadata.source_label === 'DC output voltage')
        ?.evidence?.filter((e) => e.role === 'label'),
    ).toHaveLength(2);
    expect(r.bridge.projected_proposal_ids).toHaveLength(3);
  });
  it.each(['explicit', 'incomplete'] as const)(
    'requires complete explicit source dimension axes: %s',
    async (dimensions) => {
      const r = await prepare({ method: 'painted', dimensions });
      if (r.status !== 'review_ready') throw Error('not ready');
      const axes = r.qualified_facts.filter((f) =>
        ['Width', 'Height', 'Depth'].includes(f.metadata.source_label ?? ''),
      );
      expect(axes.map((f) => [f.metadata.source_label, f.metadata.raw_value])).toEqual(
        dimensions === 'explicit'
          ? expect.arrayContaining([
              ['Width', '32 mm'],
              ['Height', '125.2 mm'],
              ['Depth', '102 mm'],
            ])
          : [],
      );
      expect(r.bridge.projected_proposal_ids).toHaveLength(dimensions === 'explicit' ? 5 : 2);
      if (dimensions === 'explicit') {
        const old = buildProductionSemanticProposals(
          {
            facts: r.qualified_facts,
            source_acquisitions: r.source_acquisitions,
            reconciliation: r.reconciliation,
          },
          'semantic-assertions.v6',
        );
        expect(
          old.filter((p) => p.target?.startsWith('dimensions_mm.') && p.disposition === 'mapped'),
        ).toEqual([]);
      }
    },
  );
  it('retains unknown note scope without engineering projection', async () => {
    const r = await prepare({ note: 'unknown' });
    if (r.status !== 'review_ready') throw Error('not ready');
    expect(r.qualified_facts).toHaveLength(3);
    expect(r.bridge.projected_proposal_ids).toEqual([]);
    expect(
      r.qualified_facts.every((f) => f.evidence?.some((e) => e.context?.kind === 'unresolved')),
    ).toBe(true);
  });
  it('preserves explicit general note conditions in projection', async () => {
    const r = await prepare({ note: 'general' });
    if (r.status !== 'review_ready') throw Error('not ready');
    expect(r.bridge.projected_proposal_ids).toHaveLength(3);
    expect(
      r.qualified_facts.every((f) =>
        f.evidence?.some((e) => e.context?.kind === 'source_semantic' && e.text.includes('25 C')),
      ),
    ).toBe(true);
  });
});
