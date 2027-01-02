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
import { timeCurrentExtrema, type ComponentLibraryRecord } from '@expedition/engineering-core';
import { evaluateCanonicalBatteryChargeAcceptance } from '../../engineering-core/src/canonical-battery-charge.js';
import { batteryAssemblyBasis } from '../../engineering-core/src/conditional-engineering.js';
import { evaluateComponentCompatibility } from '../../engineering-core/src/component-library.js';
import { evaluateProductWitness } from '../../engineering-core/src/product-binding-evaluation.js';
import { evaluateProductSelection } from '../../engineering-core/src/product-selection.js';
import { constructSystemChoices } from '../../engineering-core/src/system-option-construction.js';
import { recommendationPolicy } from '../../engineering-core/src/recommendation.js';
import { qualifiedAcProfile } from '../../engineering-core/src/ac-design-fitting.js';
import { bindInstalledOperating } from '../../engineering-core/src/installed-operating-bridge.js';
import type { WholeSystemEvaluationInput } from '../../engineering-core/src/engineering-passport-contracts.js';
import { qualifyDcSource } from '../../engineering-core/src/dc-system-design-operating.js';
import { designDcSystems } from '../../engineering-core/src/dc-system-design.js';
import { evaluateInstalledSystem } from '../../engineering-core/src/engineering-passport.js';
import {
  evaluatePlacement,
  type RecordPracticalFinding,
} from '../../engineering-core/src/installation-placement.js';
import { hasCurrentCanonicalVerification } from '../../engineering-core/src/canonical-verification.js';
import type { InstalledSystemContext } from '../../engineering-core/src/installed-system-context.js';
import type { ProposedInstallation } from '../../engineering-core/src/practical-installation-contracts.js';
import { missionBatteryLimit } from '../../engineering-core/src/mission-storage.js';
import {
  evaluateInstalledConnection,
  logicalElectricalConnections,
} from '../../engineering-core/src/physical-connections.js';
import {
  matingPoint,
  pvCableAssemblyFit,
  pvMates,
} from '../../engineering-core/src/pv-mating-assembly.js';
import { verifySyntheticRecord } from '../../engineering-core/tests/fixtures/verification.js';
import { designCorrectedPvRequirements } from '../../engineering-core/tests/fixtures/dc-design-products.js';
import { verifiedSelectionRequest } from '../../engineering-core/tests/fixtures/selection.js';
import {
  prepareProductionIngestReview,
  preparedEngineeringRatings,
  bindPreparedEngineeringRatings,
  buildProductionSemanticProposals,
  buildDocumentExtractionArtifact,
  buildProductionProductCandidate,
  bindProductionSupply,
  extractPdfDocument,
  qualifyDocumentExtraction,
  reconcileQualifiedFactsForWholeIntake,
  replaySemanticAssertion,
  publicationBindingReview,
  artifactReference,
  finalizeProductionIngest,
  readEngineeringVerificationPreview,
  reviewPackageSnapshot,
  verifyCanonicalEngineering,
  type ProductionApproval,
} from '../src/index.js';
import { layoutPdfSource } from './fixtures/layout-pdf.js';
import { captureEngineeringProof } from '../../engineering-core/tests/fixtures/engineering-proof.js';
import { admitTestProduct, prepareHtmlProduct } from './fixtures/ordinary-product.js';

type Revision = Parameters<typeof prepareProductionIngestReview>[0]['preparation_revision'];
const prepare = (
  options: Parameters<typeof layoutPdfSource>[0] = {},
  revision?: Revision | true,
  publisher = 'Independent Example',
  manufacturer = 'Independent Example',
) =>
  prepareProductionIngestReview({
    preparation_revision: revision === true ? 'manufacturer-reconciliation.v1' : revision,
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'layout.fixture',
      manufacturer,
      product_model: 'EX-42',
      ...(options.splitMatrix ? {} : { manufacturer_part_number: 'ORDER-42' }),
      official_product_uri: 'https://example.test/product',
    },
    adapter: {
      async capture(request) {
        if (request.uri.endsWith('.pdf'))
          return { status: 'success' as const, issues: [], source: layoutPdfSource(options) };
        const html = `<html><body><script type="application/ld+json">{"@type":"Organization","name":${JSON.stringify(publisher)},"url":"https://example.test/"}</script><main><h1>EX-42</h1><a href="https://example.test/layout.pdf">Specifications</a></main></body></html>`;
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

describe('independent PDF layout production mechanisms', () => {
  it('requires the complete cover axis and preserves independent checks on withdrawal and shutdown', async () => {
    const read = async (
      splitMatrix: NonNullable<NonNullable<Parameters<typeof layoutPdfSource>[0]>['splitMatrix']>,
    ) => {
      const p = await prepare({ splitMatrix });
      if (p.status !== 'review_ready') throw Error('Expected prepared matrix');
      const rows = preparedEngineeringRatings(p);
      captureEngineeringProof('column-matrix-' + splitMatrix.replaceAll('_', '-'), {
        rows,
        proposals: p.proposals,
        qualified: p.qualified_facts,
        projected: p.bridge.projected_proposal_ids,
      });
      return { p, rows };
    };
    const { p, rows } = await read('complete');
    const draft = bindPreparedEngineeringRatings(
      p,
      rows.map((r) => ({ fact_id: r.id })),
    );
    expect(draft.facts.find((f) => f.quantity === 'input_current_max')?.normalized.value).toBe(33);
    expect(draft.facts.find((f) => f.quantity === 'output_power')?.normalized.value).toBe(290);
    expect(rows).toHaveLength(6);
    expect((await read('other_cover')).rows).toEqual([]);
    for (const [shape, withdrawal] of [
      ['withdraw_current', 'input_current_max'],
      ['shutdown', 'input_voltage_range'],
    ] as const) {
      const next = await read(shape);
      expect(next.rows.map((r) => r.meaning.quantity).sort()).toEqual(
        rows
          .map((r) => r.meaning.quantity)
          .filter((q) => q !== withdrawal)
          .sort(),
      );
    }
  });
  it('replays a wrapped issuer footer without borrowing foreign or conflicting declarations', async () => {
    async function prepareDirect(
      footer: 'matching' | 'foreign_site' | 'competing',
      revision?: Revision,
    ) {
      const source = layoutPdfSource({ copyrightFooter: footer, pvReference: 'matched' });
      return prepareProductionIngestReview({
        preparation_revision: revision,
        intake: {
          schema_version: '1.0',
          artifact_kind: 'product_intake',
          id: 'layout.wrapped-copyright',
          manufacturer: 'Example-Devices',
          product_model: 'EX-42',
          manufacturer_part_number: 'ORDER-42',
          official_product_uri: source.requested_uri,
        },
        adapter: {
          async capture() {
            return { status: 'success', source, issues: [] };
          },
        },
        policy: { max_captured_candidates: 0 },
      });
    }
    const accepted = await prepareDirect('matching');
    expect(accepted.status).toBe('review_ready');
    if (accepted.status !== 'review_ready') throw Error('Expected ordinary PDF preparation');
    expect(accepted.preparation_revision).toBe('engineering-ingestion-contract.v19');
    expect(accepted.bridge.sources[0]?.publisher).toBe('Example-Devices, Inc');
    expect(
      accepted.qualified_facts.some(
        (fact) =>
          fact.evidence?.filter(({ note }) => note === 'pdf-publisher-copyright.v1').length === 3,
      ),
    ).toBe(true);
    for (const [footer, revision] of [
      ['matching', 'engineering-ingestion-contract.v18'],
      ['foreign_site', undefined],
      ['competing', undefined],
    ] as const) {
      const withheld = await prepareDirect(footer, revision);
      expect(withheld.status).toBe('review_ready');
      if (withheld.status === 'review_ready') expect(withheld.bridge.sources).toEqual([]);
    }
  });

  it('keeps an exact horizontal model schedule reviewable without assuming port or duty', async () => {
    const prepareDirect = (
      schedule: 'matching' | 'wrong_model' | 'withdrawn',
      loadTitle?: string,
    ) => {
      const source = layoutPdfSource({ horizontalSchedule: schedule, loadTitle });
      return prepareProductionIngestReview({
        intake: {
          schema_version: '1.0',
          artifact_kind: 'product_intake',
          id: 'layout.horizontal-schedule',
          manufacturer: 'Example Devices',
          product_model: 'EX-42',
          official_product_uri: source.requested_uri,
        },
        adapter: {
          async capture() {
            return { status: 'success', source, issues: [] };
          },
        },
        policy: { max_captured_candidates: 0 },
      });
    };
    const [exact, wrong, withdrawn] = await Promise.all(
      (['matching', 'wrong_model', 'withdrawn'] as const).map((s) => prepareDirect(s)),
    );
    expect(exact.status).toBe('review_ready');
    if (exact.status !== 'review_ready') throw Error('Expected ordinary PDF preparation');
    const voltage = exact.proposals.find((proposal) =>
      proposal.semantic_assertions?.some(
        (assertion) =>
          assertion.rule.interpreter === 'publication-engineering-rating.v2' &&
          assertion.normalized_value === 120,
      ),
    );
    expect(voltage).toMatchObject({
      target: 'electrical.input_voltage_v',
      disposition: 'unresolved',
    });
    expect(exact.bridge.projected_proposal_ids).not.toContain(voltage?.id);
    for (const [heading, count] of [
      ['EX-42', 2],
      ['EX-99', 0],
    ] as const) {
      const titled = await prepareDirect('matching', heading);
      if (titled.status !== 'review_ready') throw Error('Expected ordinary PDF preparation');
      const measurements = titled.proposals
        .filter((q) => q.disposition === 'mapped')
        .flatMap((q) => q.semantic_assertions ?? [])
        .filter((a) => a.normalized_value === 120 || a.normalized_value === 0.9);
      expect(measurements).toHaveLength(count);
      expect(
        measurements.every(
          (m) =>
            m.qualifiers.direction === 'input' &&
            !m.qualifiers.electrical_domain &&
            !m.qualifiers.rating_basis,
        ),
      ).toBe(true);
    }
    for (const result of [wrong, withdrawn]) {
      expect(result.status).toBe('review_ready');
      if (result.status === 'review_ready') {
        expect(
          result.proposals.some((row) =>
            row.semantic_assertions?.some(
              (assertion) => assertion.rule.interpreter === 'publication-engineering-rating.v2',
            ),
          ),
        ).toBe(false);
      }
    }
  });

  it('carries exact model-owned source rows through the ordinary reviewer and guarded write without inventing topology', async () => {
    const rows = [
      ['SKU', 'OR-31'],
      ['Nominal input voltage (Side A)', '24 V'],
      ['Nominal output voltage (Side B)', '12 V'],
    ] as const;
    const prepare = (code: string, sourceRows = rows as readonly (readonly [string, string])[]) =>
      prepareHtmlProduct(
        'Fictional Converter',
        code,
        sourceRows,
        'Fictional Electrical Works',
        'table',
      );
    const [owned, wrong, withdrawn] = await Promise.all([
      prepare('OR-31'),
      prepare('OR-32'),
      prepare('OR-31', rows.slice(0, 2)),
    ]);
    const target = 'electrical.output_voltage_v';
    const proposed = owned.proposals.find((row) => row.target === target);
    expect(owned.preparation_revision).toBe('engineering-ingestion-contract.v19');
    expect(proposed).toMatchObject({
      disposition: 'mapped',
      proposed_value: 12,
      semantic_assertions: [
        expect.objectContaining({
          normalized_unit: 'V',
          qualifiers: {
            direction: 'output',
            rating_basis: 'nominal',
            source_conditions: ['Nominal output voltage (Side B)'],
          },
        }),
      ],
    });
    const exact = owned.qualified_facts.find((f) => f.id === proposed?.fact_refs?.[0]?.reference);
    expect(exact?.evidence).toContainEqual(
      expect.objectContaining({
        role: 'value',
        text: '12 V',
        locator: expect.objectContaining({ path: expect.stringMatching(/\/tr\[3\]\/cell\[2\]$/) }),
      }),
    );
    for (const input of [wrong, withdrawn])
      expect(
        input.proposals.some((row) => row.target === target && row.disposition === 'mapped'),
      ).toBe(false);

    const root = await mkdtemp(join(tmpdir(), 'expedition-explicit-rating-review-'));
    try {
      const { unverified, verified } = await admitTestProduct(owned, root, {
        approved_fields: [],
        approved_qualified_value_ids: [proposed!.qualified_value!.id],
        product_role: 'dc_dc_converter',
        category: 'dc_dc_converter',
      });
      expect(hasCurrentCanonicalVerification(unverified)).toBe(false);
      expect(hasCurrentCanonicalVerification(verified)).toBe(true);
      expect(verified.qualified_values).toEqual([expect.objectContaining({ target, value: 12 })]);
      expect(verified.ports ?? []).toEqual([]);
      expect(verified.electrical?.output_voltage_v).toBeUndefined();
      const architecture = verifiedSelectionRequest().generation.candidates[0]!;
      const role = architecture.required_roles.find(
        ({ function: kind }) => kind === 'dc_conversion',
      )!;
      const scopeGate = (record: ComponentLibraryRecord) =>
        evaluateProductWitness(architecture, role, record, {
          interfaces: {},
          paths: {},
        }).gates.find((gate) => gate.constraint.kind === 'interface');
      expect(scopeGate(unverified)?.truth).toBe('UNKNOWN');
      expect(scopeGate(verified)?.truth).toBe('UNKNOWN');
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it('offers a guarded discharge draft from a projected rating without defining installed ports', async () => {
    const rows = [
      ['SKU', 'PACK-31'],
      ['Max Continuous Discharge Current', '85 A'],
      ['Nominal Voltage', '24 V'],
    ] as const;
    const prepare = (sourceRows: readonly (readonly [string, string])[]) =>
      prepareHtmlProduct('Fictional Pack', 'PACK-31', sourceRows, 'Fictional Cell Works', 'table');
    const prepared = await prepare(rows);
    const rating = preparedEngineeringRatings(prepared).find(
      (candidate) => candidate.meaning.quantity === 'discharge_current',
    );
    expect(rating?.meaning).toMatchObject({
      value: 85,
      basis: 'continuous',
      review: 'battery_discharge_terminal',
      conditions: [{ key: 'duty', value: 'continuous', unit: 'text' }],
    });
    expect(() => bindPreparedEngineeringRatings(prepared, [{ fact_id: rating!.id }])).toThrow(
      /exact battery/,
    );
    const draft = bindPreparedEngineeringRatings(prepared, [
      {
        fact_id: rating!.id,
        interpretation: {
          scope: 'battery_discharge_terminal',
          rationale: 'Synthetic reviewer exercising the guarded preview.',
        },
      },
    ]);
    expect(draft.facts[0]).toMatchObject({
      quantity: 'discharge_current',
      normalized: { value: 85, unit: 'A' },
      basis: 'continuous',
      direction: 'output',
      electrical_domain: 'dc',
    });
    const withdrawn = await prepare([rows[0], rows[2]]);
    expect(
      preparedEngineeringRatings(withdrawn).some(
        (candidate) => candidate.meaning.quantity === 'discharge_current',
      ),
    ).toBe(false);
    expect(withdrawn.bridge.candidate?.component_data.qualified_values).toContainEqual(
      expect.objectContaining({ target: 'electrical.nominal_voltage_v', value: 24 }),
    );
  });
  it('retains the official publisher declaration while binding the exact authored identity', async () => {
    const options = { ratingMatrix: 'complete' } as const;
    const official = await prepare(options, undefined, 'Independent Example Corporation');
    const foreign = await prepare(options, undefined, 'Independent Example Services Corporation');
    const competing = await prepare(
      options,
      undefined,
      'Independent Example Corporation',
      'Independent Example Limited',
    );
    const row = preparedEngineeringRatings(official).find(
      ({ meaning }) => meaning.quantity === 'input_current_max',
    );
    expect(row).toMatchObject({
      declared_publisher: 'Independent Example Corporation',
      source: { publisher: 'Independent Example', model: 'EX-42' },
    });
    if (!row) throw Error('Expected an official model-specific rating');
    expect(bindPreparedEngineeringRatings(official, [{ fact_id: row.id }]).sources).toEqual([
      row.source,
    ]);
    expect(preparedEngineeringRatings(foreign)).toEqual([]);
    expect(preparedEngineeringRatings(competing)).toEqual([]);
  });

  it('keeps model-owned input limits and requests exact review of centered AC ratings', async () => {
    const now = await prepare({ ratingMatrix: 'complete' });
    const prior = await prepare({ ratingMatrix: 'complete' }, 'engineering-ingestion-contract.v15');
    const adverse = await Promise.all([
      prepare({ ratingMatrix: 'wrong_heading' }),
      prepare({ ratingMatrix: 'unknown_note' }),
      prepare({ ratingMatrix: 'partial_row' }),
      prepare({ ratingMatrix: 'wrong_model' }),
    ]);
    if (now.status !== 'review_ready' || prior.status !== 'review_ready')
      throw Error('Expected prepared rating matrix');
    expect(now.preparation_revision).toBe('engineering-ingestion-contract.v16');
    const rows = preparedEngineeringRatings(now);
    const row = (quantity: string) => rows.find(({ meaning }) => meaning.quantity === quantity)!;
    const maximumInput = row('input_current_max');
    const voltageInput = row('input_voltage_range');
    const output = row('output_voltage_tolerance_range');
    const frequency = row('output_frequency_range');
    const outputMax = row('output_current_max');
    const power = row('output_power');
    expect(maximumInput?.meaning).toMatchObject({ value: 51, basis: 'absolute', domain: 'dc' });
    expect(voltageInput?.meaning.value).toEqual({ min: 23, max: 31 });
    for (const candidate of [output, frequency, outputMax, power]) {
      expect(candidate?.question).toContain('exact selected model');
      expect(now.proposals.find(({ id }) => id === candidate.proposal_id)?.disposition).toBe(
        'unresolved',
      );
      expect(() => bindPreparedEngineeringRatings(now, [{ fact_id: candidate.id }])).toThrow(
        'selected model',
      );
    }
    const selection = [maximumInput, voltageInput, output, frequency, outputMax, power].map(
      (candidate) => ({
        fact_id: candidate.id,
        ...(candidate.question
          ? {
              interpretation: {
                scope: 'shared_model_cell' as const,
                rationale:
                  'The synthetic source deliberately includes these rows in the same shared output group.',
              },
            }
          : {}),
      }),
    );
    const bound = bindPreparedEngineeringRatings(now, selection);
    expect(
      bound.facts.find((fact) => fact.quantity === 'output_voltage_tolerance_range')?.normalized
        .value,
    ).toEqual({ min: 135.24, max: 140.76 });
    expect(
      bound.facts.find((fact) => fact.quantity === 'output_voltage_nominal')?.normalized.value,
    ).toBe(138);
    expect(bound.facts.find((fact) => fact.quantity === 'output_current_max')?.conditions).toEqual([
      { key: 'ambient_temperature_c', value: 30, unit: 'degC' },
    ]);
    expect(bound.facts.find((fact) => fact.quantity === 'output_power')?.conditions).toEqual([
      { key: 'ambient_temperature_c', value: 30, unit: 'degC' },
      { key: 'power_factor', value: 1, unit: 'fraction' },
      { key: 'load_kind', value: 'resistive', unit: 'text' },
      { key: 'duty', value: 'continuous', unit: 'text' },
    ]);
    expect(
      power.evidence
        .filter((item) => item.role === 'qualifier')
        .some((item) => item.text?.includes('All power ratings')),
    ).toBe(true);
    expect(preparedEngineeringRatings(prior)).toEqual([]);
    expect(preparedEngineeringRatings(adverse[0]!)).toEqual([]);
    expect(preparedEngineeringRatings(adverse[1]!)).toEqual([]);
    expect(preparedEngineeringRatings(adverse[3]!)).toEqual([]);
    expect(
      preparedEngineeringRatings(adverse[2]!).some(
        (item) => item.meaning.quantity === 'input_current_max',
      ),
    ).toBe(false);
  });
  it('uses the publisher printed in an exact authoritative PDF without borrowing from a catalog', async () => {
    const prepareDirect = (
      publisherFooter: 'matching' | 'foreign_contact' | 'competing',
      preparation_revision?: Revision,
    ) => {
      const source = layoutPdfSource({ publisherFooter, pvReference: 'matched' });
      return prepareProductionIngestReview({
        preparation_revision,
        intake: {
          schema_version: '1.0',
          artifact_kind: 'product_intake',
          id: 'layout.direct-publisher',
          manufacturer: 'Example',
          product_model: 'EX-42',
          official_product_uri: source.requested_uri,
        },
        adapter: {
          async capture() {
            return { status: 'success', issues: [], source };
          },
        },
      });
    };
    const current = await prepareDirect('matching');
    expect(current.status).toBe('review_ready');
    if (current.status !== 'review_ready') throw new Error('Expected an exact PDF preparation');
    expect(current.preparation_revision).toBe('engineering-ingestion-contract.v24');
    const previous = await prepareDirect('matching', 'engineering-ingestion-contract.v14');
    expect(previous.status === 'review_ready' && previous.preparation_revision).toBe(
      'engineering-ingestion-contract.v14',
    );
    expect(
      previous.status === 'review_ready' &&
        previous.bridge.candidate?.component_data.engineering_profile,
    ).toMatchObject({ pv: { voc_v: { value: 24.34 } } });
    expect(current.bridge.candidate?.component_data.engineering_profile).toMatchObject({
      pv: { voc_v: { value: 24.34 } },
    });
    expect(current.bridge.sources[0]?.publisher).toBe('EXAMPLE');
    expect(current.bridge.publications?.[0]?.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'imprint',
          text: 'EXAMPLE reserves the right to revise this document.',
          locator: '/pdf/page/1/text/32',
        }),
        expect.objectContaining({
          role: 'referenced_site',
          text: 'www.example.test',
          locator: '/pdf/page/1/text/33',
        }),
        expect.objectContaining({
          role: 'contact_email',
          text: 'office@example.test',
          locator: '/pdf/page/1/text/34',
        }),
      ]),
    );
    // Earlier preparations attached the contact stack to every fact.
    if (previous.status !== 'review_ready')
      throw new Error('Expected the historical PDF preparation');
    const trace = previous.qualified_facts.find(
      (fact) => fact.metadata.source_label === 'Voltage Open Circuit Voc(V)',
    );
    expect(
      trace?.evidence
        ?.filter(({ note }) => note === 'pdf-publisher-contact.v1')
        .map(({ text, locator }) => [text, locator?.page]),
    ).toEqual([
      ['EXAMPLE reserves the right to revise this document.', 1],
      ['www.example.test', 1],
      ['office@example.test', 1],
    ]);
    for (const comparison of [
      await prepareDirect('foreign_contact'),
      await prepareDirect('competing'),
      await prepareDirect('matching', 'engineering-ingestion-contract.v13'),
    ]) {
      expect(comparison.status === 'review_ready' && comparison.bridge.candidate).toBeUndefined();
    }
  });
  it('uses a scoped corporate contact stack on an official PDF and withholds competing evidence', async () => {
    const direct = (corporateFooter: 'matching' | 'no_phone' | 'foreign_site' | 'competing') => {
      const source = layoutPdfSource({ corporateFooter, pvReference: 'matched' });
      return prepareProductionIngestReview({
        intake: {
          schema_version: '1.0',
          artifact_kind: 'product_intake',
          id: 'layout.corporate-publisher',
          manufacturer: 'Example Devices',
          product_model: 'EX-42',
          official_product_uri: source.requested_uri,
        },
        adapter: {
          async capture() {
            return { status: 'success', issues: [], source };
          },
        },
      });
    };
    const accepted = await direct('matching');
    expect(accepted.status).toBe('review_ready');
    if (accepted.status !== 'review_ready') throw new Error('expected source review');
    expect(accepted.preparation_revision).toBe('engineering-ingestion-contract.v17');
    expect(accepted.bridge.sources[0]?.publisher).toBe('Example Devices, Inc.');
    expect(accepted.bridge.candidate).toBeDefined();
    for (const variant of ['no_phone', 'foreign_site', 'competing'] as const) {
      const withheld = await direct(variant);
      expect(withheld.status).toBe('review_ready');
      if (withheld.status !== 'review_ready') throw new Error('expected source review');
      expect(withheld.bridge.candidate).toBeUndefined();
      const question = withheld.bridge.non_projected.find(({ reason }) =>
        reason.includes('Identify the publisher'),
      );
      expect(question?.reason).toContain('EX-42');
      expect(question?.reason).toContain('sha256:');
    }
  });
  it('keeps a painted shared specification with its exact model and order code', async () => {
    const layout = { method: 'painted', paintedShared: true } as const;
    const current = await prepare(layout);
    const otherOrder = await prepare({ ...layout, missingIdentity: true });
    const historical = await prepare(layout, 'engineering-ingestion-contract.v12');
    const voltage = (result: typeof current) =>
      result.qualified_facts.find((fact) => fact.metadata.source_label === 'DC output voltage');
    const opaque = await prepare({ ...layout, blackBackground: true });
    expect(voltage(opaque)).toBeUndefined();
    expect(
      opaque.document_extractions.some((d) =>
        d.diagnostics?.some((x) => x.code === 'unverified_rendering'),
      ),
    ).toBe(true);
    expect(voltage(current)).toMatchObject({
      qualifier_version: '2.1.0',
      metadata: {
        raw_value: '24 VDC',
        applicability: { kind: 'exact_mpn_or_sku', value: 'ORDER-42' },
      },
    });
    expect(current.status === 'review_ready' && current.preparation_revision).toBe(
      'engineering-ingestion-contract.v13',
    );
    expect(
      current.qualified_facts.some((fact) => fact.metadata.source_label === 'Accessory voltage'),
    ).toBe(false);
    expect(voltage(otherOrder)).toBeUndefined();
    expect(voltage(historical)).toBeUndefined();
    if (current.status !== 'review_ready') throw Error('Expected a review candidate');
    const supply = current.proposals.find(
      (row) => row.target === 'electrical.input_voltage_range_v',
    );
    expect(supply?.qualified_value?.value).toEqual({ min: 8, max: 70 });
    const binding = bindProductionSupply(current, supply!.id, 'fixture.painted-supply');
    expect(binding?.draft.product.manufacturer_part_number).toBe('ORDER-42');
    expect(binding?.draft.facts[0]).toMatchObject({
      normalized: { value: { min: 8, max: 70 }, unit: 'V' },
    });
  });

  it('applies ordinary auxiliary placement and thermal ratings at the same proposed location', async () => {
    const rows = [
      ['Outer dimensions (h x w x d)', '40 x 30 x 20 mm'],
      ['Mounting orientation base-down', 'Body axes xyz; permitted surfaces: cabinet-floor'],
      ['Clearance for base-down: ventilation', 'Before 0, 0, 0 mm; after 15, 0, 0 mm; required'],
      ['Operating ambient temperature range', '0 to 40 °C'],
      ['Allowed cooling airflow', 'crossflow'],
      ['Maximum heat rejection in operating', '7 W'],
      ['Maximum continuous output across ambient interval', '10 W from 0 to 30 °C'],
    ] as const;
    const root = await mkdtemp(join(tmpdir(), 'ordinary-auxiliary-thermal-'));
    try {
      const ordinary = await admitTestProduct(
        await prepareHtmlProduct(
          'Pipit Auxiliary Regulator',
          'PAR-10',
          rows,
          'Fictional Pipit Controls',
        ),
        root,
        {
          approved_fields: ['dimensions_mm', 'installation_requirements'],
          category: 'other',
          product_role: 'other',
        },
      );
      const thermal = ordinary.verified.installation_requirements?.thermal;
      expect(thermal).toMatchObject({
        rating_environment_basis: 'published-installation-environment.v1',
        allowed_airflow: ['crossflow'],
      });
      expect(thermal).not.toHaveProperty('allowed_enclosures');
      const evaluate = (
        record: ComponentLibraryRecord,
        ambient: number,
        capacity: number,
        width = 100,
      ) => {
        const plan: ProposedInstallation = {
          version: 'proposed-installation.v2',
          id: 'fictional-installation',
          assumption_id: 'fixture-cabinet',
          locations: [
            {
              id: 'aux-bay',
              surface_kind: 'cabinet-floor',
              volume: { origin_mm: [0, 0, 0], size_mm: [width, 100, 100] },
              obstructions: [],
              thermal: {
                ambient_c: { min: ambient, max: ambient },
                airflow: 'crossflow',
                enclosure: 'open-back',
                cooling_capacity: [
                  { mode_id: 'operating', maximum_w: capacity, assumption_id: 'fixture-cabinet' },
                ],
              },
            },
          ],
          placements: [
            {
              instance_id: 'aux',
              component_id: record.id,
              location_id: 'aux-bay',
              orientation_id: 'base-down',
              origin_mm: [0, 0, 0],
            },
          ],
          fixed_placements: [],
          routes: [],
          terminations: [],
          settings: [],
          fitted_parts: [],
          purchasing: [],
          commissioning: [],
        };
        const verified = hasCurrentCanonicalVerification(record);
        const warnings: { code: string; message: string; instance_id?: string }[] = [];
        const decisions: Record<string, unknown> = {};
        const finding: RecordPracticalFinding = (category, id, check, status, reason) => {
          decisions[`${category}:${id}:${check}`] = { status, reason };
        };
        const context = {
          instances: new Map([['aux', { id: 'aux', component_id: record.id }]]),
          assumptions: new Map([
            [
              'fixture-cabinet',
              {
                id: 'fixture-cabinet',
                origin: 'project',
                statement:
                  'Fictional project location, operating ambient and independently assessed cooling capacity.',
              },
            ],
          ]),
          componentFor: () => record,
          consume: <T>(_: ComponentLibraryRecord, _path: string, value: T) =>
            verified ? value : undefined,
          topology: { edges: [{ kind: 'power_path', id: 'aux-conversion', instance_id: 'aux' }] },
          decisions: [
            {
              id: 'operating-dispatch:aux-conversion',
              status: 'satisfied',
              inputs: { required_output_w: 8 },
            },
          ],
          warnings,
        } as unknown as InstalledSystemContext;
        const equipment = evaluatePlacement(
          context,
          plan,
          new Map([['aux', verified ? record.installation_requirements : undefined]]),
          finding,
        );
        return { plan, equipment, decisions, warnings };
      };
      const covered = evaluate(ordinary.verified, 25, 10);
      const outside = evaluate(ordinary.verified, 35, 10);
      const inadequateCooling = evaluate(ordinary.verified, 35, 4);
      const cramped = evaluate(ordinary.verified, 25, 10, ordinary.verified.dimensions_mm!.x + 10);
      const pending = evaluate(ordinary.unverified, 25, 10);
      expect(covered.decisions).toMatchObject({
        'placement:aux:body': { status: 'satisfied' },
        'thermal:aux:clearance:ventilation': { status: 'satisfied' },
        'thermal:aux:output_derating': { status: 'satisfied' },
        'thermal:aux-bay:cooling:operating': { status: 'satisfied' },
      });
      expect(covered.warnings).toContainEqual(
        expect.objectContaining({
          instance_id: 'aux',
          code: 'published_rating_conditions_unstated',
        }),
      );
      expect(outside.decisions['thermal:aux:output_derating']).toMatchObject({
        status: 'unresolved',
      });
      expect(inadequateCooling.decisions['thermal:aux-bay:cooling:operating']).toMatchObject({
        status: 'blocked',
      });
      expect(cramped.decisions['thermal:aux:clearance:ventilation']).toMatchObject({
        status: 'blocked',
      });
      expect(pending.decisions['thermal:aux:basis']).toMatchObject({ status: 'unresolved' });
      captureEngineeringProof('ordinary-auxiliary-thermal-placement', {
        review: ordinary.review,
        covered,
        outside,
        inadequateCooling,
        cramped,
        pending,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  });
  it('uses ordinary exact companion, interface and negative function declarations in product fit', async () => {
    const rows = [
      ['Function not provided: dc-to-dc conversion', 'Not provided'],
      ['Required converter inventory', 'Complete list'],
      [
        'Required converter translator',
        'Manufacturer Fictional Moor Power; model Moor Translator; order code MT-13',
      ],
      ['Required accessory inventory', 'Complete list'],
      [
        'Required accessory mount',
        'Manufacturer Fictional Moor Power; model Moor Mount; part MM-11',
      ],
      ['Interface designation inventory', 'Complete list'],
      ['Interface designation service-socket', 'Moor-Link'],
      ['DC input port feed', '20 to 28 VDC'],
    ] as const;
    const root = await mkdtemp(join(tmpdir(), 'ordinary-product-fit-inventory-'));
    try {
      const prepareFit = (
        name: string,
        code: string,
        source: readonly (readonly [string, string])[],
      ) => prepareHtmlProduct(name, code, source, 'Fictional Moor Power', 'table');
      const draft = await prepareFit('Moor Control Display', 'MD-10', rows);
      const ordinary = await admitTestProduct(draft, root, {
        approved_fields: [
          'unsupported_capabilities',
          'required_accessories',
          'required_converters',
          'interfaces',
          'ports',
        ],
        product_role: 'monitor',
        category: 'other',
      });
      const missingInventory = await prepareFit(
        'Moor Partial Display Publication',
        'MD-12',
        rows.filter(([label]) => label !== 'Required converter inventory'),
      );
      expect(missingInventory.bridge.candidate?.component_data).not.toHaveProperty(
        'required_converters',
      );
      expect(missingInventory.bridge.candidate?.component_data).toHaveProperty(
        'required_accessories',
      );
      const setup = {
        requiredChecks: ['accessory', 'converter', 'interface'],
        installedAccessories: ['fictional-moor-power.mm-11'],
        installedConverters: ['fictional-moor-power.mt-13'],
        requiredInterfaces: ['Moor-Link'],
      } as const;
      const fitted = evaluateComponentCompatibility(ordinary.verified, setup);
      const wrongConverter = evaluateComponentCompatibility(ordinary.verified, {
        ...setup,
        installedConverters: ['fictional-moor-power.mt-14'],
      });
      const missingAccessory = evaluateComponentCompatibility(ordinary.verified, {
        ...setup,
        installedAccessories: [],
      });
      expect(fitted.status).toBe('compatible');
      expect(wrongConverter.checks.converter?.status).toBe('incompatible');
      expect(missingAccessory.checks.accessory?.status).toBe('unknown');
      const architecture = verifiedSelectionRequest().generation.candidates[0]!;
      const role = architecture.required_roles.find(
        ({ function: kind }) => kind === 'dc_conversion',
      )!;
      const gateFor = (record: ComponentLibraryRecord) =>
        evaluateProductWitness(architecture, role, record, {
          interfaces: { dc: 'feed', output: null },
          paths: { supply: null },
        }).gates.find(({ constraint }) => constraint.kind === 'capability');
      const rejected = gateFor(ordinary.verified);
      const pending = gateFor(ordinary.unverified);
      expect(rejected).toMatchObject({ truth: 'NO', reason: 'explicit_negative_capability' });
      expect(pending?.truth).toBe('UNKNOWN');
      captureEngineeringProof('ordinary-product-fit-inventory', {
        review: ordinary.review,
        incomplete_companion_list: missingInventory.proposals.filter(
          ({ target }) => target === 'required_converters',
        ),
        installation: setup,
        cases: { fitted, wrongConverter, missingAccessory, rejected, pending },
      });
    } finally {
      await rm(root, { recursive: true });
    }
  });
  it('binds an ordinary reviewed connector inventory to the exact installed power interface', async () => {
    const source = [
      ['DC input port feed', '18 to 30 VDC'],
      ['Connection point feed.plus on port feed', 'Field conductor terminal'],
      ['Connection point feed.minus on port feed', 'Field conductor terminal'],
      ['Terminal feed.plus: conductor role', 'Positive'],
      ['Terminal feed.minus: conductor role', 'Negative'],
      ['Communication interface telemetry', 'Present'],
      ['Physical connector supply-jack: family', 'Fictional two-position keyed insert'],
      ['Physical connector supply-jack: panel marking', 'POWER IN'],
      ['Physical connector data-jack: family', 'Fictional recessed six-position insert'],
      ['Physical connector reserve-jack: panel marking', 'Reserved'],
      ['Physical connector reserve-jack: family', 'Fictional flat insert'],
      ['Physical connector reserve-jack: family', 'Fictional round insert'],
      [
        'Connector mounting battery-feed: attached interface',
        'Connector supply-jack serves port feed',
      ],
      [
        'Connector mounting local-data: attached interface',
        'Connector data-jack serves communication endpoint telemetry',
      ],
      [
        'Connector mounting reserved-fit: attached interface',
        'Connector reserve-jack serves port undeclared',
      ],
      [
        'Connector mounting optional-fit: attached interface',
        'Connector reserve-jack serves port feed',
      ],
      [
        'Connector mounting optional-fit: attached interface',
        'Connector reserve-jack serves communication endpoint telemetry',
      ],
    ] as const;
    const prepareConnector = (revision: Parameters<typeof prepareHtmlProduct>[5]) =>
      prepareHtmlProduct(
        'Hawthorn Panel Interface',
        'HP-62',
        source,
        'Fictional Hawthorn Equipment',
        'metadata',
        revision,
      );
    const draft = await prepareConnector('engineering-ingestion-contract.v5');
    const historical = await prepareConnector('engineering-ingestion-contract.v4');
    expect(draft.preparation_revision).toBe('engineering-ingestion-contract.v5');
    expect(historical.preparation_revision).toBeUndefined();
    expect(historical.bridge.candidate?.component_data).toHaveProperty('ports');
    expect(historical.bridge.candidate?.component_data).not.toHaveProperty('physical_connectors');
    const root = await mkdtemp(join(tmpdir(), 'ordinary-connector-inventory-'));
    try {
      const ordinary = await admitTestProduct(draft, root, {
        approved_fields: [
          'ports',
          'connection_points',
          'physical_connection_model',
          'interaction_endpoints',
          'physical_connectors',
          'physical_connector_associations',
        ],
        product_role: 'other',
        category: 'other',
      });
      expect(ordinary.verified.physical_connectors?.map(({ id }) => id)).toEqual([
        'data-jack',
        'reserve-jack',
        'supply-jack',
      ]);
      expect(ordinary.verified.physical_connector_associations?.map(({ id }) => id)).toEqual([
        'battery-feed',
        'local-data',
      ]);
      expect(
        ordinary.verified.physical_connectors?.find(({ id }) => id === 'reserve-jack'),
      ).toEqual({
        id: 'reserve-jack',
        designation: 'Reserved',
      });
      for (const target of [
        'physical_connectors.unresolved',
        'physical_connector_associations.unresolved',
      ])
        expect(draft.proposals.find((proposal) => proposal.target === target)?.disposition).toBe(
          'unresolved',
        );
      const view = logicalElectricalConnections(ordinary.verified).find(
        ({ port_id }) => port_id === 'feed',
      );
      expect(view).toMatchObject({
        termination_family: 'Fictional two-position keyed insert',
        terminations: [{ id: 'supply-jack', designation: 'POWER IN' }],
      });
      const fitted = {
        assumption_id: 'fixture.separately-inspected-mating',
        mapping_status: 'confirmed',
        mating_compatibility: 'confirmed',
        conductor_termination: 'confirmed',
        assignments: [
          { conductor: 'positive', point_id: 'feed.plus' },
          { conductor: 'negative', point_id: 'feed.minus' },
        ],
      } as const;
      const accepted = evaluateInstalledConnection(ordinary.verified, 'feed', fitted);
      const missing = evaluateInstalledConnection(ordinary.verified, 'feed', {
        ...fitted,
        mating_compatibility: 'unresolved',
      });
      const reversed = evaluateInstalledConnection(ordinary.verified, 'feed', {
        ...fitted,
        assignments: [
          { conductor: 'positive', point_id: 'feed.minus' },
          { conductor: 'negative', point_id: 'feed.plus' },
        ],
      });
      expect(accepted.status).toBe('satisfied');
      expect(missing.status).toBe('unresolved');
      expect(reversed.status).toBe('blocked');
      captureEngineeringProof('ordinary-fitted-connector-inventory', {
        source,
        review: ordinary.review,
        logical: view,
        installed: fitted,
        decisions: { accepted, missing, reversed },
      });
    } finally {
      await rm(root, { recursive: true });
    }
  });
  it('uses admitted module reverse and fault limits in the fitted two-pole PV string consumer', async () => {
    const stc = 'STC: 25 °C cell temperature; 1000 W/m² irradiance; AM1.5G spectrum';
    const rows: [string, string][] = [
      [`Voc (${stc})`, '32 V'],
      [`Vmp (${stc})`, '25 V'],
      [`Isc (${stc})`, '5 A'],
      [`Imp (${stc})`, '4 A'],
      [`Pmax (${stc})`, '100 W'],
      ['Voc temperature coefficient', '-0.3 %/K; valid over -40 °C to 85 °C cell temperature'],
      ['Vmp temperature coefficient', '-0.10 V/K (valid for cell temperatures -40 to 85 °C)'],
      ['Voc measurement uncertainty', '0 %'],
      ['Vmp measurement uncertainty', '0 %'],
      ['Pmax measurement uncertainty', '0 %'],
      ['Maximum module system voltage', '150 V'],
      ['Maximum module series fuse rating', '12 A'],
      ['Maximum module reverse current', '8 A'],
      ['Module reverse current withstand', '1 A2s'],
      ['Maximum modules per string', '6 modules'],
      ['Maximum parallel strings', '4 strings'],
      ['Outer dimensions (h x w x d)', '700 x 600 x 25 mm'],
      ['DC output power port module', '20 to 35 VDC'],
      ['DC output port module: maximum operating current', '8 A'],
      ['DC output port module: maximum operating power', '100 W'],
    ];
    for (const polarity of ['positive', 'negative']) {
      const point = 'module.' + polarity;
      rows.push(
        [`Connection point ${point} on port module`, 'Field conductor terminal'],
        [`Terminal ${point}: conductor role`, polarity],
        [`Terminal ${point}: conductor area`, '1 to 25 mm²'],
        [`Terminal ${point}: conductor material`, 'Copper'],
        [`Terminal ${point}: insulation type`, 'XLPE'],
        [`Terminal ${point}: working DC voltage`, '150 VDC'],
        [`Terminal ${point}: continuous DC current`, '20 A'],
        [`Terminal ${point}: DC fault energy withstand`, '900 A²s'],
      );
    }
    const prepared = await prepareHtmlProduct(
      'Fable Solar Module',
      'FS-60',
      rows,
      'Fictional Fable Panels',
      'metadata',
      'engineering-ingestion-contract.v4',
    );
    const root = await mkdtemp(join(tmpdir(), 'fitted-solar-source-'));
    try {
      const { verified, review } = await admitTestProduct(prepared, root, {
        approved_fields: [
          'dimensions_mm',
          'engineering_profile',
          'ports',
          'connection_points',
          'physical_connection_model',
        ],
        category: 'solar_panel',
        product_role: 'other',
      });
      const base = designCorrectedPvRequirements(true);
      const catalog = base.catalog.map((item) =>
        item.id.endsWith('.e4-pv-module') ? verified : item,
      );
      const design = designDcSystems(base).candidates[0]!;
      const install = structuredClone(
        design.scenarios![0]!.recommendation.options[0]!.passport.input,
      );
      const array = install.architecture.power_topology!.pv_array!;
      const moduleIds = new Set(
        array.strings.flatMap(({ module_instance_ids }) => module_instance_ids),
      );
      for (const instance of install.architecture.installation.component_instances)
        if (moduleIds.has(instance.id)) Object.assign(instance, { component_id: verified.id });
      Object.assign(array.installation, { spectrum: 'AM1.5G' });
      for (const string of array.installation.strings)
        Object.assign(string, { module_id: verified.id });
      const passport = evaluateInstalledSystem(install, catalog);
      const decisionId = 'installed-pv:charging.solar:pv-string-1';
      const installed = passport.decisions.find(({ id }) => id === decisionId);
      expect(installed).toMatchObject({
        inputs: {
          reverse_current_a: 12,
          protection_checks: { reverse_continuity: 'satisfied', reverse_withstand: 'satisfied' },
        },
      });
      expect(passport.component_bindings.some(({ record }) => record.id === verified.id)).toBe(
        true,
      );
      const adverse = structuredClone(passport.input);
      const fault = adverse.architecture.power_topology!.pv_array!.fault!;
      Object.assign(fault, { maximum_clearing_s: 0.001 });
      const refitted = evaluateInstalledSystem(adverse, catalog);
      expect(refitted.decisions.find(({ id }) => id === decisionId)).toMatchObject({
        status: 'blocked',
        inputs: { protection_checks: { total_clearing: 'satisfied', time: 'blocked' } },
      });
      captureEngineeringProof('ordinary-fitted-pv-reverse', {
        source: rows,
        review,
        passport,
        tightened_clearing_window: refitted.decisions.find(({ id }) => id === decisionId),
      });
    } finally {
      await rm(root, { recursive: true });
    }
  }, 90_000);

  it('admits a continuous charge ceiling only from an independently owned battery row', async () => {
    const prepareBattery = (role: string, current: string, revision?: Revision) =>
      prepareHtmlProduct(
        'Birch Pack',
        'BP-33',
        [
          ['Product role', role],
          ['Nominal battery capacity', '80 Ah'],
          ['Maximum continuous charge current', current],
        ],
        'Fictional Birch Equipment',
        'metadata',
        revision,
      );
    const current = await prepareBattery('Battery', '45 A');
    const archived = await prepareBattery('Battery', '45 A', 'engineering-ingestion-contract.v3');
    const timed = await prepareBattery('Battery', '90 A for 20 s');
    const charger = await prepareBattery('Charger', '45 A');
    const field = 'battery.charge_current.maximum_continuous_a';
    expect(current.bridge.candidate?.field_evidence[field]).toHaveLength(1);
    expect(current.bridge.candidate?.component_data).toMatchObject({
      battery: { charge_current: { maximum_continuous_a: 45 }, nominal_capacity_ah: 80 },
    });
    for (const held of [archived, timed, charger])
      expect(held.bridge.candidate?.field_evidence[field]).toBeUndefined();
  });

  it('projects a battery member nominal voltage separately from its published system class', async () => {
    const prepareNameplate = (role: string, value: string, revision?: Revision) =>
      prepareHtmlProduct(
        'Alder Storage Member',
        'ASM-19',
        [
          ['Battery type', role],
          ['Nominal voltage', value],
        ],
        'Fictional Alder Equipment',
        'metadata',
        revision,
      );
    const wording = '24V system class / 25.6V nominal';
    const current = await prepareNameplate('Heated LiFePO4 battery', wording);
    const historical = await prepareNameplate(
      'Heated LiFePO4 battery',
      wording,
      'engineering-ingestion-contract.v12',
    );
    const charger = await prepareNameplate('Lithium battery charger', wording);
    const conditional = await prepareNameplate('Heated LiFePO4 battery', wording + ' at 25 °C');
    const target = 'electrical.nominal_voltage_v';
    expect(current.preparation_revision).toBe('engineering-ingestion-contract.v13');
    expect(current.bridge.candidate?.component_data.electrical).toEqual({
      nominal_voltage_v: 25.6,
    });
    const proposal = current.proposals.find((entry) => entry.target === target);
    expect(proposal?.evidence_refs?.length).toBeGreaterThan(0);
    expect(proposal?.provenance.rule_version).toBe('production-semantic-bridge.v17');
    expect(historical.bridge.candidate?.component_data.qualified_values).toEqual(
      expect.arrayContaining([expect.objectContaining({ target, value: 25.6 })]),
    );
    for (const held of [historical, charger, conditional])
      expect(held.bridge.candidate?.field_evidence[target]).toBeUndefined();
  });

  it('admits a distinct logical storage interface from owned battery service statements', async () => {
    const rows = [
      ['Battery type', 'Rechargeable LiFePO4 battery'],
      ['Operating voltage range', '20 - 29.2V'],
      ['Continuous charge current', '40 A recommended / 50% charge-rate guidance'],
      ['Max continuous discharge', '90 A'],
    ] as const;
    const prepareStorage = (spec: readonly (readonly [string, string])[], revision?: Revision) =>
      prepareHtmlProduct(
        'Marsh Storage',
        'MS-47',
        spec,
        'Fictional Marsh Works',
        'metadata',
        revision,
      );
    const prepared = await prepareStorage(rows);
    const missing = await prepareStorage(rows.slice(0, -1));
    const conflict = await prepareStorage([...rows, ['Operating voltage range', '19 - 29.2V']]);
    const historical = await prepareStorage(rows, 'engineering-ingestion-contract.v12');
    for (const held of [missing, conflict, historical]) {
      expect(held.bridge.candidate?.component_data.ports).toBeUndefined();
      expect(held.bridge.candidate?.component_data.capabilities).toBeUndefined();
    }
    expect(prepared.preparation_revision).toBe('engineering-ingestion-contract.v13');
    const root = await mkdtemp(join(tmpdir(), 'expedition-source-battery-interface-'));
    try {
      const { verified, unverified } = await admitTestProduct(prepared, root, {
        approved_fields: ['ports', 'capabilities'],
        product_role: 'battery',
        category: 'battery',
      });
      expect(hasCurrentCanonicalVerification(unverified)).toBe(false);
      expect(hasCurrentCanonicalVerification(verified)).toBe(true);
      expect(verified.ports).toEqual([
        {
          id: 'battery',
          direction: 'bidirectional',
          domain: 'dc',
          voltage_v: { min: 20, max: 29.2 },
        },
      ]);
      expect(verified.capabilities).toEqual([
        { id: 'storage.battery', type: 'energy_storage', port_ids: ['battery'] },
      ]);
      expect(verified.connection_points).toBeUndefined();
      expect(verified.battery?.charge_current?.maximum_continuous_a).toBeUndefined();
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it('keeps paired heated cell limits bound to agreeing Celsius and Fahrenheit endpoints', async () => {
    const prepareRange = (fahrenheit: string, revision?: Revision) =>
      prepareHtmlProduct(
        'Alder Pack',
        'AP-33',
        [['Battery / cell charge range', '0°C to 55°C / ' + fahrenheit + ' after heating']],
        'Fictional Alder Equipment',
        'metadata',
        revision,
      );
    const ready = await prepareRange('32°F to 131°F');
    expect(ready.bridge.candidate?.component_data.engineering_profile).toMatchObject({
      battery_operating: {
        charge_range: {
          min_c: 0,
          max_c: 55,
          measurement_point: 'battery_cell',
          prerequisite: 'after_heating',
          source_basis_evidence: 'battery-operating-publication.v2',
        },
      },
    });
    const legacy = await prepareRange('32°F to 131°F', 'engineering-ingestion-contract.v3');
    const conflicting = await prepareRange('32°F to 141°F');
    for (const held of [legacy, conflicting])
      expect(held.bridge.candidate?.component_data.engineering_profile).toBeUndefined();
  });

  it('admits explicit line, neutral and protective-earth group membership without assigning PE to a power port', async () => {
    const prepareTerminals = (neutral: string) =>
      prepareHtmlProduct(
        'Single-phase Inlet',
        'AI-18',
        [
          ['AC output power port grid', '104 to 132 VAC'],
          ['Connection point line on port grid', 'Field conductor terminal'],
          ['Connection point neutral on port grid', 'Field conductor terminal'],
          ['Connection point earth on port grid', 'Field conductor terminal'],
          ['Terminal line: conductor role', 'Line'],
          ['Terminal neutral: conductor role', neutral],
          ['Terminal earth: conductor role', 'Protective earth'],
          ['Terminal line: continuous AC current', '20 A RMS'],
        ],
        'Fictional Alder Equipment',
      );
    const prepared = await prepareTerminals('Neutral');
    const conflicting = await prepareTerminals('Negative');
    expect(conflicting.bridge.candidate?.component_data.physical_connection_model).toBeUndefined();
    const root = await mkdtemp(join(tmpdir(), 'expedition-physical-terminals-'));
    try {
      const { verified } = await admitTestProduct(prepared, root, {
        approved_fields: ['ports', 'connection_points', 'physical_connection_model'],
        category: 'other',
        product_role: 'other',
      });
      expect(verified.physical_connection_model?.groups[0]?.terminal_ids).toEqual([
        'earth',
        'line',
        'neutral',
      ]);
      expect(verified.physical_connection_model?.terminals).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ point_id: 'earth', conductor: 'protective_earth' }),
          expect.objectContaining({ point_id: 'neutral', conductor: 'ac_neutral' }),
        ]),
      );
      expect(
        verified.connection_points?.find((point) => point.id === 'earth')?.port_id,
      ).toBeUndefined();
      expect(
        verified.connection_points?.find((point) => point.id === 'line')?.termination_rating,
      ).toMatchObject({
        domain: 'ac',
        continuous_a: 20,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it('composes separate battery-bank permissions and consumes them under current authority', async () => {
    const specification = [
      ['Nominal battery voltage', '24 V'],
      ['Nominal capacity', '100 Ah'],
      ['Continuous discharge current', '100 A'],
      ['Recommended charging current', '40 A'],
      ['Peak discharge current', '200 A for 5 seconds'],
      ['Maximum batteries in series', '2 batteries in series'],
      ['Maximum units in parallel', 'up to 4 units'],
      ['Series and parallel in the same bank', 'Not allowed'],
      ['Charging cell temperature range', '5 to 40 °C; after preheating'],
      ['Charging BMS low-temperature cutoff at cell', 'Trip at -5 °C; resume at 5 °C'],
    ] as const;
    const prepareBank = (rows: readonly (readonly [string, string])[]) =>
      prepareHtmlProduct('RB-40', 'RB-40', rows, 'Fixture');
    const prepared = await prepareBank(specification);
    const incomplete = await prepareBank(
      specification.filter(([name]) => !name.startsWith('Peak')),
    );
    const conflicting = await prepareBank([
      ...specification,
      ['Series connection limit', '3 batteries'],
    ]);
    expect(prepared.bridge.candidate?.component_data.conditional_engineering).toMatchObject({
      kind: 'battery_bank',
      max_series: 2,
      max_parallel: 4,
      combined_supported: false,
      recommended_charge_a: 40,
      peak_duration_s: 5,
    });
    expect(prepared.bridge.candidate?.component_data.engineering_profile).toMatchObject({
      battery_operating: {
        charge_range: {
          min_c: 5,
          max_c: 40,
          measurement_point: 'battery_cell',
          prerequisite: 'after_heating',
        },
        bms_cutoffs: [{ operation: 'charge', threshold_c: -5, recovery_c: 5 }],
      },
    });
    const recovered = incomplete.bridge.candidate?.component_data.conditional_engineering;
    expect(recovered).toMatchObject({
      continuous_discharge_a: 100,
      max_series: 2,
      max_parallel: 4,
      combined_supported: false,
    });
    expect(recovered).not.toHaveProperty('peak_discharge_a');
    const before = await prepareHtmlProduct(
      'RB-40',
      'RB-40',
      specification.filter(([name]) => !name.startsWith('Peak')),
      'Fixture',
      'metadata',
      'engineering-ingestion-contract.v13',
    );
    for (const held of [before, conflicting])
      expect(held.proposals).toContainEqual(
        expect.objectContaining({ target: 'conditional_engineering', disposition: 'unresolved' }),
      );
    const partialRoot = await mkdtemp(join(tmpdir(), 'partial-bank-source-'));
    try {
      const { verified } = await admitTestProduct(incomplete, partialRoot, {
        approved_fields: Object.keys(incomplete.bridge.candidate!.field_evidence),
        category: 'battery',
        product_role: 'battery',
      });
      expect(verified.conditional_engineering).toMatchObject({
        continuous_discharge_a: 100,
        max_series: 2,
      });
    } finally {
      await rm(partialRoot, { recursive: true });
    }
    const root = await mkdtemp(join(tmpdir(), 'expedition-bank-'));
    try {
      const records = await admitTestProduct(prepared, root, {
        approved_fields: Object.keys(prepared.bridge.candidate!.field_evidence),
        category: 'battery',
        product_role: 'battery',
      });
      const bank = records.verified.conditional_engineering;
      if (bank?.kind !== 'battery_bank') throw Error('Isolated bank was not admitted.');
      const basis = {
        assumption_id: 'verified-members',
        instance_id: 'bank',
        matched_installation: 'confirmed' as const,
        members: [0, 1].map((index) => ({
          unit_id: `battery-${index}`,
          component_id: records.verified.id,
          publication_applicability: 'confirmed' as const,
          age_group: 'matched',
          capacity_ah: 100,
          state_of_charge_percent: 70,
        })),
      };
      expect(batteryAssemblyBasis(bank, records.verified.id, 'bank', 1, 2, basis)).toBe(
        'satisfied',
      );
      expect(batteryAssemblyBasis(bank, records.verified.id, 'bank', 2, 2, basis)).toBe('blocked');
      expect(batteryAssemblyBasis(bank, records.verified.id, 'bank', 1, 2)).toBe('unresolved');
      const available = {
        currentA: 35,
        powerW: 840,
        totalResolved: true,
        sourceIds: ['fixture-source'],
      };
      const charge = (component: ComponentLibraryRecord) =>
        evaluateCanonicalBatteryChargeAcceptance({
          component,
          instanceId: 'bank',
          selectedTopology: { seriesCount: 1, parallelCount: 1 },
          chargingScenario: {
            scenarioId: 'independent-35-a',
            batteryVoltageV: 24,
            severity: 'PASS',
            code: 'fixture',
            message: 'Independently specified current',
            installedCapability: available,
            activeConfiguredCapability: available,
            availableCapability: available,
            contributingSources: [],
            inactiveSources: [],
            unresolvedSources: [],
            invalidSources: [],
            issues: [],
          },
        });
      expect(charge(records.verified)).toMatchObject({
        canonicalAuthority: 'current_content',
        publicationComparison: {
          comparedCurrentA: 35,
          unitRecommendationA: 40,
          status: 'within_recommendation',
        },
        hardAcceptanceResolved: false,
      });
      expect(charge(records.unverified).canonicalAuthority).toBe('withheld');
      const input = {
        requirements: {},
        architecture: {
          installation: {
            component_instances: [{ id: 'bank', component_id: records.verified.id }],
          },
        },
      } as WholeSystemEvaluationInput;
      const operating = (
        component: ComponentLibraryRecord,
        value_c: number,
        measurement_point: 'battery_cell' | 'ambient',
        heater_state: 'after_heating' | 'not_after_heating',
      ) => {
        const receipt = bindInstalledOperating(input, [component], {
          version: 'installed-operating-scenario.v1',
          uses: [
            {
              instance_id: 'bank',
              battery: {
                operation: 'charge',
                heater_state,
                requires_bms_recovery: true,
                temperature: {
                  value_c,
                  measurement_point,
                  rationale: 'Independently supplied temperature point',
                },
              },
            },
          ],
        });
        expect(receipt.version).toBe('installed-operating-binding.v3');
        return Object.fromEntries(receipt.checks.map((row) => [row.code, row.status]));
      };
      expect(operating(records.verified, 5, 'battery_cell', 'after_heating')).toMatchObject({
        battery_temperature_range: 'ELIGIBLE',
        bms_recovery_unmodeled: 'UNRESOLVED',
      });
      expect(
        operating(records.verified, 4, 'battery_cell', 'after_heating').battery_temperature_range,
      ).toBe('BLOCKED');
      expect(
        operating(records.verified, 10, 'ambient', 'after_heating')
          .battery_temperature_location_unknown,
      ).toBe('UNRESOLVED');
      expect(
        operating(records.verified, 10, 'battery_cell', 'not_after_heating')
          .battery_heating_context_unknown,
      ).toBe('UNRESOLVED');
      expect(
        operating(records.unverified, 10, 'battery_cell', 'after_heating')
          .battery_temperature_source_unknown,
      ).toBe('UNRESOLVED');
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it('admits an exact AC pass-through rating and withholds an unrelated or incomplete path', async () => {
    const rows = [
      ['AC input power port grid', '100 to 130 VAC'],
      ['AC output power port load', '100 to 130 VAC'],
      ['AC transfer path relay', 'from grid to load'],
      ['Single-phase AC service: equipment role', 'transfer'],
      ['Single-phase AC service: input port', 'grid'],
      ['Single-phase AC service: output port', 'load'],
      ['Single-phase AC service: voltage range', '100 to 130 VAC'],
      ['Single-phase AC service: frequency range', '59 to 61 Hz'],
      ['Single-phase AC service: ambient temperature', '0 to 45 °C'],
      ['Single-phase AC service: continuous real power', '1500 W'],
      ['Single-phase AC service: continuous apparent power', '1600 VA'],
      ['Single-phase AC service: continuous RMS current', '15 A'],
      ['Single-phase AC service: waveform', 'Sinusoidal'],
      ['Transfer: path', 'relay'],
      ['Pass-through: input voltage', '104 to 126 VAC'],
      ['Pass-through: input frequency', '59 to 61 Hz'],
      ['Pass-through: continuous rating', '1200 W; 1400 VA; 12 A RMS'],
    ] as const;
    const prepareTransfer = (source: readonly (readonly [string, string])[]) =>
      prepareHtmlProduct('Transit Switch', 'TS-12', source, 'Fixture');
    const prepared = await prepareTransfer(rows);
    const wrongPath = await prepareTransfer(
      rows.map(([name, value]) => [name, name === 'Transfer: path' ? 'other-relay' : value]),
    );
    expect(wrongPath.bridge.candidate?.component_data.ac_equipment).not.toHaveProperty(
      'passthrough',
    );
    expect(wrongPath.proposals).toContainEqual(
      expect.objectContaining({
        target: 'ac_equipment.operating_modes',
        disposition: 'unresolved',
      }),
    );
    const root = await mkdtemp(join(tmpdir(), 'expedition-transfer-'));
    try {
      const records = await admitTestProduct(prepared, root, {
        approved_fields: ['ports', 'capabilities', 'power_paths', 'ac_equipment'],
        category: 'other',
        product_role: 'other',
      });
      expect(qualifiedAcProfile(records.unverified)).toBeUndefined();
      expect(qualifiedAcProfile(records.verified)?.passthrough).toMatchObject({
        path_id: 'relay',
        input_voltage_v: { min: 104, max: 126 },
        real_w: 1200,
        apparent_va: 1400,
        rms_a: 12,
      });
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it('composes separate mounting and kit publications and preserves the usable member on a conflict', async () => {
    const rows = [
      ['Mounting position upright', 'Body axes xyz; permitted surfaces: bulkhead'],
      ['Clearance for upright: ventilation', 'Before 0, 0, 20 mm; after 0, 0, 40 mm; required'],
      ['Kit includes BKT-44', '2 supplied'],
      ['Included package part HDW-50', '4 pieces'],
      ['Kit weight basis', 'Includes all included parts'],
      [
        'Control adapter required for remote monitoring',
        '1 × Wren Controls, model Data Bridge, part DB-41; hardware revision B2; protocol LocalBus/2',
      ],
    ] as const;
    const prepareKit = (source: readonly (readonly [string, string])[]) =>
      prepareHtmlProduct('Wren Mounting Pack', 'WM-52', source, 'Fixture');
    const prepared = await prepareKit(rows);
    const incomplete = await prepareKit(rows.filter(([label]) => !label.startsWith('Clearance')));
    const conflict = await prepareKit([...rows, ['Kit includes BKT-44', '3 supplied']]);
    expect(
      incomplete.bridge.candidate?.component_data.installation_requirements,
    ).not.toHaveProperty('mounting');
    expect(conflict.bridge.candidate?.component_data.installation_requirements).toHaveProperty(
      'mounting',
    );
    expect(conflict.bridge.candidate?.component_data.installation_requirements).not.toHaveProperty(
      'kit',
    );
    const root = await mkdtemp(join(tmpdir(), 'expedition-mounting-kit-'));
    try {
      const records = await admitTestProduct(prepared, root, {
        approved_fields: ['installation_requirements', 'engineering_profile'],
        category: 'other',
        product_role: 'other',
      });
      expect(records.verified.installation_requirements).toMatchObject({
        mounting: {
          orientations: [
            { id: 'upright', clearances: [{ requirement: 'mandatory', after_mm: [0, 0, 40] }] },
          ],
        },
        kit: {
          mass_basis: 'assembly_includes_constituents',
          contents: [
            { id: 'BKT-44', quantity: 2 },
            { id: 'HDW-50', quantity: 4 },
          ],
        },
      });
      expect(
        records.verified.installation_requirements?.kit?.contents[0]?.component_id,
      ).toBeUndefined();
      const profile = records.verified.engineering_profile!;
      const peer = {
        component_id: 'wren-controls.db-41',
        model: 'Data Bridge',
        revision: 'B2',
        protocol: 'LocalBus/2',
        count: 1,
      };
      const evaluate = (installed_modules: (typeof peer)[]) =>
        replayEngineeringEnvelope(
          buildPortableEngineeringEnvelope({
            schema_version: 'engineering-envelope-input.v1',
            profiles: [profile],
            operating: {
              component_id: profile.component_id,
              mode: 'remote-monitoring',
              demands: [],
              installed_modules,
            },
          }),
        ).result;
      const matching = evaluate([peer]);
      expect(matching.checks).toContainEqual(
        expect.objectContaining({
          code: 'assembly_protocol',
          status: 'ELIGIBLE',
        }),
      );
      expect(matching.installation_safety).toBe('not_evaluated');
      expect(evaluate([{ ...peer, protocol: 'LocalBus/1' }]).checks).toContainEqual(
        expect.objectContaining({
          code: 'assembly_protocol',
          status: 'BLOCKED',
        }),
      );
      expect(evaluate([]).checks).toContainEqual(
        expect.objectContaining({
          code: 'assembly_member_missing',
          status: 'UNRESOLVED',
        }),
      );
      expect(evaluate([{ ...peer, model: 'Parallel Bridge' }]).checks).toContainEqual(
        expect.objectContaining({
          code: 'assembly_identity_count',
          status: 'BLOCKED',
        }),
      );
    } finally {
      await rm(root, { recursive: true });
    }
  });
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
  it('retains a power coefficient only with the exact module Pmax reference', async () => {
    const current = await prepare({ pvReference: 'matched', pvPowerCoefficient: true });
    const historical = await prepare(
      { pvReference: 'matched', pvPowerCoefficient: true },
      'engineering-ingestion-contract.v12',
    );
    const withoutReference = await prepare({
      pvReference: 'separate-block',
      pvPowerCoefficient: true,
    });
    const profile = (result: typeof current) =>
      result.status === 'review_ready' &&
      result.bridge.candidate?.component_data.engineering_profile;
    expect(current.preparation_revision).toBe('engineering-ingestion-contract.v13');
    expect(profile(current)).toHaveProperty('pv.coefficients.pmax', {
      value: -0.38,
      unit: 'percent/K',
      evidence_ids: [expect.any(String)],
    });
    expect(profile(historical)).not.toHaveProperty('pv.coefficients.pmax');
    expect(profile(withoutReference)).toBeFalsy();
  });
  it('composes source-owned reference values and requires approval for isolated canonical admission', async () => {
    const prepared = await prepare({ pvReference: 'matched' });
    if (prepared.status !== 'review_ready') throw Error('not ready');
    const archived = await prepare({ pvReference: 'matched' }, 'review-readiness.v1');
    const priorContract = await prepare(
      { pvReference: 'matched' },
      'engineering-ingestion-contract.v8',
    );
    const currentReplay = await prepare(
      { pvReference: 'matched' },
      'engineering-ingestion-contract.v9',
    );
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
    expect(prepared.preparation_revision).toBe('engineering-ingestion-contract.v9');
    expect(currentReplay).toEqual(prepared);
    expect(
      priorContract.status === 'review_ready' &&
        priorContract.bridge.candidate?.component_data.engineering_profile,
    ).not.toHaveProperty('pv.coefficients');
    const profile = prepared.bridge.candidate?.component_data.engineering_profile;
    expect(profile).toHaveProperty('pv.coefficients.voc', {
      value: -0.36,
      unit: 'percent/K',
      evidence_ids: expect.arrayContaining([
        prepared.qualified_facts.find(
          ({ metadata }) => metadata.source_label === 'Temperature Coefficient Of Voc',
        )?.id,
      ]),
    });
    expect(profile).not.toHaveProperty('pv.coefficients.voc.cell_domain_c');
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
            cell_min_c: 0,
            cell_temperature_rationale: 'Independent modeled cell temperature.',
            irradiance_w_m2: 1000,
            spectrum: 'AM1.5G',
            current_upper_factors: {
              isc: 1.1,
              imp: 1.1,
              rationale: 'Fictional installed exposure bound for this test.',
            },
          },
        });
        expect(replayEngineeringEnvelope(receipt)).toEqual(receipt);
        expect(receipt.result.checks).toContainEqual(
          expect.objectContaining({ code: 'cold_voc_prerequisites', status: 'UNRESOLVED' }),
        );
        expect(receipt.result.calculations.some(({ id }) => id.endsWith('.cold_voc'))).toBe(false);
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
  it('feeds published PV coefficients and tracker headroom into the existing voltage checks', async () => {
    const reference = 'STC: 25 °C cell temperature; 1000 W/m² irradiance; AM1.5G spectrum';
    const moduleRows = [
      [`Voc (${reference})`, '20 V'],
      [`Vmp (${reference})`, '17 V'],
      [`Isc (${reference})`, '1.5 A'],
      [`Imp (${reference})`, '1.2 A'],
      [`Pmax (${reference})`, '20 W'],
      [
        'Temperature coefficient of open-circuit voltage',
        '−0.4 %/K; valid over -20 °C to 70 °C cell temperature',
      ],
      ['Vmp temperature coefficient', '-0.05 V/K (valid for cell temperatures -20 to 70 °C)'],
      ['Open circuit voltage measurement uncertainty', '±2 %'],
      ['Relative measurement uncertainty for Vmp', '1 %'],
      ['Pmax measurement uncertainty', '1 %'],
      ['Maximum module system voltage', '25 V'],
    ] as const;
    const module = await prepareHtmlProduct(
      'Aspen Module',
      'AM-34',
      moduleRows,
      'Fixture',
      'table',
    );
    const alternative = await prepareHtmlProduct(
      'Osprey Module',
      'OP-84',
      [
        [`Open-circuit voltage (${reference})`, '20 V'],
        [`Voltage at maximum power (${reference})`, '17 V'],
        ['Voc temperature coefficient', '-0.4 percent per °C'],
        ['Cell temperature validity range for Voc coefficient', '-20 to 70 °C'],
        [
          'Temperature coefficient for maximum power point voltage',
          '-0.05 V/°C; valid from -20 to 70 °C cell temperature',
        ],
        ['Measurement uncertainty of Voc', '0.02 fraction'],
        ['Measurement tolerance for Vmp', '±1 %'],
      ],
      'Osprey Energy',
    );
    const fixtureMeaning = {
      coefficients: {
        voc: { value: -0.4, unit: 'percent/K', cell_domain_c: { min: -20, max: 70 } },
        vmp: { value: -0.05, unit: 'V/K', cell_domain_c: { min: -20, max: 70 } },
      },
      uncertainty_fraction: { voc: { value: 0.02 }, vmp: { value: 0.01 } },
    };
    expect(module.bridge.candidate?.component_data.engineering_profile).toMatchObject({
      pv: fixtureMeaning,
    });
    expect(alternative.bridge.candidate?.component_data.engineering_profile).toMatchObject({
      pv: fixtureMeaning,
    });
    expect(
      (
        alternative.bridge.candidate?.component_data
          .engineering_profile as unknown as EngineeringProfile
      ).pv?.coefficients?.voc?.evidence_ids,
    ).toHaveLength(2);
    const incomplete = await prepareHtmlProduct(
      'Aspen Module',
      'AM-34',
      moduleRows.map(([label, value]) => [
        label,
        label.startsWith('Temperature coefficient')
          ? '-0.4 %/K; operating temperature -20 to 70 °C'
          : value,
      ]),
      'Fixture',
      'table',
    );
    expect(incomplete.bridge.candidate?.component_data.engineering_profile).toHaveProperty(
      'pv.voc_v',
    );
    expect(incomplete.bridge.candidate?.component_data.engineering_profile).not.toHaveProperty(
      'pv.coefficients.voc',
    );
    expect(incomplete.proposals).toContainEqual(
      expect.objectContaining({
        target: 'engineering_profile.pv.coefficients.voc',
        disposition: 'unresolved',
      }),
    );
    const controller = await prepareHtmlProduct(
      'Aspen Regulator',
      'AR-35',
      [
        ['Tracker primary: input terminals', 'pv-in'],
        ['Tracker primary: absolute open-circuit voltage', '45 V'],
        ['MPPT primary: operating voltage window (Vmp)', '14 to 21 VDC'],
        ['MPPT primary: PV startup voltage above the battery', '3 V'],
        ['MPPT primary: running voltage above battery voltage', '2 V'],
        ['MPPT primary: restart voltage above battery', '3.5 V'],
        ['Tracker primary: terminal pv-in maximum short-circuit current', '2.1 A'],
        ['Tracker primary: terminal pv-in maximum operating current', '1.8 A'],
        [
          'Tracker primary: maximum array reference power',
          '25 W for 12 V battery class; clipping prohibited',
        ],
      ],
      'Fixture',
    );
    const root = await mkdtemp(join(tmpdir(), 'expedition-pv-voltage-'));
    try {
      const admit = async (
        prepared: typeof module,
        category: 'solar_panel' | 'solar_charge_controller',
      ) => {
        const approval: ProductionApproval = {
          schema_version: '1.0',
          artifact_kind: 'approval',
          id: `approval.fixture.${category}`,
          review_package: artifactReference('review_package', prepared.review_package),
          review_package_snapshot: reviewPackageSnapshot(prepared.review_package),
          semantic_snapshot: prepared.review_package.semantic_snapshot,
          reviewer_id: 'reviewer.synthetic',
          decision: 'approved',
          reviewed_at: '2026-10-08T00:00:00.000Z',
          promotion_decisions: {
            approved_fields: ['engineering_profile'],
            evidence_acknowledged: true,
            product_role: category === 'solar_panel' ? 'other' : category,
            category,
          },
        };
        const admitted = await finalizeProductionIngest(prepared, approval, {
          destinationRoot: root,
          write: true,
        });
        expect(admitted.write_result.status).toBe('written');
        const record = parseYaml(
          await readFile(admitted.write_result.path!, 'utf8'),
        ) as ComponentLibraryRecord;
        expect(record.verification_status).toBe('unverified');
        const origin = { job_id: prepared.intake.id, approval, finalization: admitted };
        const preview = await readEngineeringVerificationPreview(root, origin);
        expect(preview.current).toBe(false);
        await verifyCanonicalEngineering({
          root,
          origin,
          expected_snapshot: preview.snapshot,
          operator_label: 'Fictional fixture engineering reviewer',
          recorded_at: '2026-10-09T00:00:00.000Z',
        });
        const completed = await readEngineeringVerificationPreview(root, origin);
        expect(completed.current).toBe(true);
        const verified = completed.record as ComponentLibraryRecord;
        expect(verified).toHaveProperty('engineering_verification_history');
        expect(
          verified.engineering_profile?.evidence.every((e) => e.origin === 'source_stated'),
        ).toBe(true);
        return { record, verified };
      };
      const pvModule = (await admit(module, 'solar_panel')).verified.engineering_profile!;
      const controllerRecords = await admit(controller, 'solar_charge_controller');
      const pvController = controllerRecords.verified.engineering_profile!;
      const run = (
        series_count: number,
        cell_min_c = -10,
        battery_max_v = 13,
        authority: ComponentLibraryRecord | null = controllerRecords.verified,
        operating?: {
          isc?: number;
          imp?: number;
          batteryClass?: number;
          restartObserved?: boolean;
        },
      ) => {
        const receipt = buildPortableEngineeringEnvelope({
          ...(authority
            ? {
                schema_version: 'engineering-envelope-input.v2' as const,
                pv_controller_record: authority,
              }
            : { schema_version: 'engineering-envelope-input.v1' as const }),
          profiles: [pvModule, pvController],
          pv: {
            controller_id: pvController.component_id,
            strings: [
              {
                id: 'string-1',
                module_id: pvModule.component_id,
                tracker_id: 'primary',
                terminal_id: 'pv-in',
                series_count,
              },
            ],
            cell_min_c,
            cell_max_c: 50,
            start_cell_c: 35,
            ...(operating?.restartObserved === false ? {} : { restart_cell_c: 40 }),
            battery_max_v,
            battery_nominal_v: operating?.batteryClass ?? 12,
            current_upper_factors: {
              isc: operating?.isc ?? 1,
              imp: operating?.imp ?? 1,
              rationale: 'Independent project upper factors for this fictional irradiance window.',
            },
            irradiance_w_m2: 1000,
            spectrum: 'AM1.5G',
            cell_temperature_rationale:
              'Project test cell temperatures within the publication domain unless varied.',
          },
        });
        expect(receipt.result.rule_version).toBe(
          authority ? 'engineering-envelope.v3' : 'engineering-envelope.v2',
        );
        expect(receipt.result.installation_safety).toBe('not_evaluated');
        expect(replayEngineeringEnvelope(receipt)).toEqual(receipt);
        return Object.fromEntries(receipt.result.checks.map((check) => [check.code, check]));
      };
      const eligible = run(1);
      expect(eligible.absolute_cold_voc).toMatchObject({
        status: 'ELIGIBLE',
        actual: expect.closeTo(23.256),
        limit: 45,
      });
      expect(eligible.operating_lower_voltage).toMatchObject({
        status: 'ELIGIBLE',
        actual: expect.closeTo(15.5925),
        limit: 14,
      });
      expect(eligible.operating_upper_voltage).toMatchObject({
        status: 'ELIGIBLE',
        limit: 21,
      });
      expect(eligible.start_headroom).toMatchObject({
        status: 'ELIGIBLE',
        actual: expect.closeTo(16.335),
        limit: 16,
      });
      expect(run(2).absolute_cold_voc).toMatchObject({
        status: 'BLOCKED',
        actual: expect.closeTo(46.512),
      });
      expect(eligible.module_system_voltage).toMatchObject({ status: 'ELIGIBLE', limit: 25 });
      expect(run(2).module_system_voltage).toMatchObject({ status: 'BLOCKED', limit: 25 });
      expect(run(2).operating_upper_voltage).toMatchObject({ status: 'BLOCKED', limit: 21 });
      expect(run(1, -10, 14).start_headroom).toMatchObject({ status: 'BLOCKED', limit: 17 });
      expect(run(1, -30).absolute_cold_voc).toMatchObject({ status: 'UNRESOLVED' });
      const verifiedController = controllerRecords.verified;
      const covered = run(1, -10, 12);
      const excessShortCircuit = run(1, -10, 12, verifiedController, { isc: 1.5 });
      const excessOperating = run(1, -10, 12, verifiedController, { imp: 1.6 });
      const unknownBatteryClass = run(1, -10, 12, verifiedController, { batteryClass: 24 });
      const missingRestart = run(1, -10, 12, verifiedController, { restartObserved: false });
      expect(covered.start_headroom?.status).toBe('ELIGIBLE');
      expect(covered.run_headroom?.status).toBe('ELIGIBLE');
      expect(covered.restart_headroom?.status).toBe('ELIGIBLE');
      expect(eligible.restart_headroom?.status).toBe('BLOCKED');
      expect(missingRestart.restart_headroom?.status).toBe('UNRESOLVED');
      expect(missingRestart.start_headroom?.status).toBe('ELIGIBLE');
      expect(excessShortCircuit.terminal_short_circuit_current).toMatchObject({
        status: 'BLOCKED',
        actual: 2.25,
        limit: 2.1,
      });
      expect(excessShortCircuit.terminal_operating_current?.status).toBe('ELIGIBLE');
      expect(excessOperating.terminal_operating_current).toMatchObject({
        status: 'BLOCKED',
        actual: expect.closeTo(1.92),
        limit: 1.8,
      });
      expect(excessOperating.terminal_short_circuit_current?.status).toBe('ELIGIBLE');
      expect(covered.conditional_pv_power?.status).toBe('ELIGIBLE');
      expect(run(2).conditional_pv_power?.status).toBe('BLOCKED');
      expect(unknownBatteryClass.conditional_pv_power?.status).toBe('UNRESOLVED');
      expect(unknownBatteryClass.absolute_cold_voc?.status).toBe('ELIGIBLE');
      for (const withheld of [
        null,
        controllerRecords.record,
        { ...controllerRecords.verified, source_refs: [] },
        { ...controllerRecords.verified, model: 'Different exact SKU' },
      ]) {
        expect(run(1, -10, 13, withheld).operating_max_basis_unknown).toMatchObject({
          status: 'UNRESOLVED',
        });
      }
      captureEngineeringProof('ordinary-pv-tracker-conditions', {
        module: module.review_package,
        controller: controller.review_package,
        covered,
        excessShortCircuit,
        excessOperating,
        unknownBatteryClass,
        missingRestart,
        restartOnly: eligible,
        withheld: run(1, -10, 12, controllerRecords.record),
      });
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it('uses reciprocal exact source mating and keeps independent terminal constraints available', async () => {
    const socket = [
      ['DC output power port solar', '15 to 40 VDC'],
      ['Connection point pin on port solar', 'Mating connector'],
      ['Terminal pin: DC mating interface', 'socket-6'],
      ['Terminal pin: DC polarity', 'Positive'],
      ['Terminal pin: Accepted mates', 'plug-6'],
      ['Connection point lug on port solar', 'Field conductor terminal'],
      ['Terminal lug: Conductor cross-section', '4 to 10 mm²'],
      ['Terminal lug: Conductor material', 'Copper'],
    ] as const;
    const plug = [
      ['DC input power port solar', '15 to 40 VDC'],
      ['Connection point pin on port solar', 'Mating connector'],
      ['Connection point pin DC mating interface', 'plug-6'],
      ['Connection point pin DC polarity', 'Positive'],
      ['Connection point pin accepted mate interfaces', 'socket-6'],
    ] as const;
    const primary = await prepareHtmlProduct('Larch Socket', 'LS-7', socket, 'Fixture', 'table');
    const secondary = await prepareHtmlProduct('Larch Plug', 'LP-8', plug, 'Fixture');
    const missing = await prepareHtmlProduct(
      'Larch Socket partial',
      'LS-9',
      socket.filter(([label]) => !label.endsWith('Accepted mates')),
      'Fixture',
    );
    const cable = await prepareHtmlProduct(
      'Larch Factory Lead',
      'LC-8',
      [
        ['DC bidirectional power port lead', '15 to 40 VDC'],
        ['Connection point keyed on port lead', 'Mating connector'],
        ['Connection point tail on port lead', 'Field conductor terminal'],
        ['Factory cable end points', 'keyed, tail'],
        ['Factory cable length', '120 cm'],
        ['Factory cable conductor area', '6 mm²'],
        ['Factory cable conductor material', 'Copper'],
        ['Factory cable insulation type', 'XLPE'],
        ['Factory cable field end', 'tail, positive'],
      ],
      'Fixture',
      'table',
    );
    const root = await mkdtemp(join(tmpdir(), 'expedition-pv-mating-'));
    try {
      const admit = async (prepared: typeof primary) => {
        const approval: ProductionApproval = {
          schema_version: '1.0',
          artifact_kind: 'approval',
          id: `approval.${prepared.intake.manufacturer_part_number}`,
          review_package: artifactReference('review_package', prepared.review_package),
          review_package_snapshot: reviewPackageSnapshot(prepared.review_package),
          semantic_snapshot: prepared.review_package.semantic_snapshot,
          reviewer_id: 'reviewer.synthetic',
          decision: 'approved',
          reviewed_at: '2026-10-08T00:00:00.000Z',
          promotion_decisions: {
            approved_fields: [
              'ports',
              'connection_points',
              ...(prepared === cable ? ['preterminated_dc_cable'] : []),
            ],
            evidence_acknowledged: true,
            product_role: 'other',
            category: 'connector',
          },
        };
        const result = await finalizeProductionIngest(prepared, approval, {
          destinationRoot: root,
          write: true,
        });
        expect(result.write_result.status).toBe('written');
        const record = parseYaml(
          await readFile(result.write_result.path!, 'utf8'),
        ) as ComponentLibraryRecord;
        expect(record.verification_status).toBe('unverified');
        return verifySyntheticRecord({ ...record, verification_status: 'verified' });
      };
      const a = await admit(primary);
      const b = await admit(secondary);
      const partial = await admit(missing);
      const factory = await admit(cable);
      const keyed = (record: ComponentLibraryRecord) =>
        matingPoint(
          record,
          record.connection_points?.find((point) => point.id === 'pin'),
        );
      expect(pvMates(keyed(a), keyed(b), 'positive')).toBe('satisfied');
      expect(pvMates(keyed(a), keyed(b), 'negative')).toBe('blocked');
      expect(pvMates(keyed(partial), keyed(b), 'positive')).toBe('unresolved');
      expect(a.connection_points?.find((point) => point.id === 'lug')).toMatchObject({
        termination_rating: { area_mm2: { min: 4, max: 10 }, materials: ['copper'] },
      });
      const leg = { area_mm2: 6, length_m: 1.2, material: 'copper', insulation_type: 'xlpe' };
      const fitted = { from_point_id: 'keyed', to_point_id: 'tail' };
      expect(pvCableAssemblyFit(factory, fitted, leg)).toBe('satisfied');
      expect(pvCableAssemblyFit(factory, fitted, { ...leg, area_mm2: 4 })).toBe('blocked');
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it('keeps port topology when a reverse-state or installation-thermal condition is unresolved', async () => {
    const sources = [
      ['DC output power port output', '18 to 28 VDC'],
      [
        'Port output: reverse current blocking',
        'Blocks reverse current in all operating states up to 30 VDC',
      ],
      ['Operating ambient temperature range', '-10 to 55 °C'],
      ['Storage ambient temperature', '-20 to 60 °C'],
      ['Allowed cooling airflow', 'forced-ventilation'],
      ['Permitted enclosure types', 'open-rack, screened'],
      ['Maximum heat dissipation in continuous', '35 W'],
      ['Required mounting hardware bracket-4', '1 required'],
    ] as const;
    const complete = await prepareHtmlProduct(
      'Tamarack Converter',
      'TA-13',
      sources,
      'Fixture',
      'table',
    );
    expect(complete.bridge.candidate?.component_data).toMatchObject({
      ports: [{ id: 'output', reverse_input_blocking: { maximum_voltage_v: 30 } }],
      installation_requirements: {
        thermal: {
          operating_ambient_c: { min: -10, max: 55 },
          storage_ambient_c: { min: -20, max: 60 },
          allowed_airflow: ['forced-ventilation'],
          allowed_enclosures: ['open-rack', 'screened'],
          heat_rejection: [{ mode_id: 'continuous', maximum_w: 35 }],
        },
        required_parts: [{ id: 'bracket-4', quantity: 1 }],
      },
    });
    const incomplete = await prepareHtmlProduct(
      'Tamarack Converter',
      'TA-13',
      sources
        .filter(([label]) => label !== 'Permitted enclosure types')
        .map(([label, value]) => [
          label,
          label.includes('reverse')
            ? 'Blocks reverse current only when switched off up to 30 VDC'
            : value,
        ]),
      'Fixture',
      'metadata',
      'engineering-ingestion-contract.v11',
    );
    expect(incomplete.bridge.candidate?.component_data).toMatchObject({
      ports: [{ id: 'output', domain: 'dc' }],
      installation_requirements: { required_parts: [{ id: 'bracket-4' }] },
    });
    expect(incomplete.bridge.candidate?.component_data).not.toHaveProperty(
      'ports.0.reverse_input_blocking',
    );
    expect(incomplete.bridge.candidate?.component_data).not.toHaveProperty(
      'installation_requirements.thermal',
    );
    const open = incomplete.proposals.filter((proposal) => proposal.disposition === 'unresolved');
    expect(open.map((proposal) => proposal.target)).toEqual(
      expect.arrayContaining(['ports.reverse_input_blocking', 'installation_requirements.thermal']),
    );
  });

  it('admits a source-owned DC fuse curve and limits the existing time-current consumer to its authority', async () => {
    const rows = [
      ['DC bidirectional power port line', '12 to 60 VDC'],
      ['DC bidirectional power port load', '12 to 60 VDC'],
      ['Conductive contact link', 'port line to port load'],
      ['DC fuse cartridge: Protected contacts', 'link'],
      ['DC fuse: Form factor', 'Fixture-S1'],
      ['DC fuse: Standard', 'Fictional manufacturer test specification FS-18'],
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
      ['Earliest operation at 100 A', '0.7 s'],
      ['Earliest operation at 300 A', '0.2 s'],
      ['Latest total clearing at 100 A', '0.8 s'],
      ['Latest total clearing at 300 A', '0.3 s'],
    ] as const;
    const prepared = await prepareHtmlProduct('Reed Fuse', 'RF-20', rows, 'Fixture', 'table');
    const incomplete = await prepareHtmlProduct(
      'Reed Fuse',
      'RF-20',
      rows.filter(([label]) => !label.endsWith('Interpolation')),
      'Fixture',
    );
    const conflicting = await prepareHtmlProduct(
      'Reed Fuse',
      'RF-20',
      rows.map(([label, value]) => [
        label,
        label === 'Latest total clearing at 300 A' ? '0.1 s' : value,
      ]),
      'Fixture',
    );
    for (const held of [incomplete, conflicting]) {
      expect(held.bridge.candidate?.component_data).toHaveProperty(
        'circuit_protection.applications.0.interruption',
      );
      expect(held.bridge.candidate?.component_data).not.toHaveProperty(
        'circuit_protection.applications.0.time_current',
      );
      expect(held.proposals).toContainEqual(
        expect.objectContaining({
          target: 'circuit_protection.time_current',
          disposition: 'unresolved',
        }),
      );
    }
    const approval: ProductionApproval = {
      schema_version: '1.0',
      artifact_kind: 'approval',
      id: 'approval.reed-fuse',
      review_package: artifactReference('review_package', prepared.review_package),
      review_package_snapshot: reviewPackageSnapshot(prepared.review_package),
      semantic_snapshot: prepared.review_package.semantic_snapshot,
      reviewer_id: 'reviewer.synthetic',
      decision: 'approved',
      reviewed_at: '2026-10-08T00:00:00.000Z',
      promotion_decisions: {
        approved_fields: ['ports', 'conductive_relationships', 'protection', 'circuit_protection'],
        evidence_acknowledged: true,
        product_role: 'fuse',
        category: 'fuse',
      },
    };
    const root = await mkdtemp(join(tmpdir(), 'expedition-fuse-curve-'));
    try {
      const finalized = await finalizeProductionIngest(prepared, approval, {
        destinationRoot: root,
        write: true,
      });
      expect(finalized.write_result.status, JSON.stringify(finalized.write_result)).toBe('written');
      const record = parseYaml(
        await readFile(finalized.write_result.path!, 'utf8'),
      ) as ComponentLibraryRecord;
      expect(record.verification_status).toBe('unverified');
      const verified = verifySyntheticRecord({ ...record, verification_status: 'verified' });
      const protection = verified.circuit_protection;
      if (!protection || protection.kind !== 'fuse') throw Error('Expected guarded fuse admission');
      const curve = protection.applications[0].time_current;
      expect(curve?.conditions).toMatchObject({
        prospective_a: { min: 100, max: 300 },
        voltage_v: { min: 24, max: 48 },
        dc_time_constant_ms: { min: 1, max: 3 },
      });
      expect(
        timeCurrentExtrema({ min: 150, max: 300 }, curve?.earliest_operation)?.min,
      ).toBeCloseTo(0.2);
      expect(
        timeCurrentExtrema({ min: 150, max: 300 }, curve?.latest_total_clearing)?.max,
      ).toBeCloseTo(0.675);
      expect(
        timeCurrentExtrema({ min: 150, max: 350 }, curve?.latest_total_clearing),
      ).toBeUndefined();
    } finally {
      await rm(root, { recursive: true });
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
    const withoutSocRows = rows.filter(([name]) => !name.includes('State of charge'));
    const withoutPublishedSoc = await prepareHtmlProduct(
      'Willow Battery',
      'WB-42',
      withoutSocRows,
      'Fixture',
    );
    expect(withoutPublishedSoc.bridge.candidate?.component_data).toMatchObject({
      ports: [expect.objectContaining({ id: 'battery' })],
      battery_discharge_service: {
        condition_basis: 'published-operating-conditions.v1',
        cell_temperature_c: { min: -10, max: 55 },
        continuous_a: 95,
      },
    });
    expect(
      withoutPublishedSoc.bridge.candidate?.component_data.battery_discharge_service,
    ).not.toHaveProperty('soc');
    // Earlier preparations keep the original mandatory SOC interpretation.
    const historical = await prepareHtmlProduct(
      'Willow Battery',
      'WB-42',
      withoutSocRows,
      'Fixture',
      'metadata',
      'engineering-ingestion-contract.v8',
    );
    expect(historical.bridge.candidate?.component_data).toHaveProperty('ports');
    expect(historical.bridge.candidate?.component_data).not.toHaveProperty(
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
      expect(missionBatteryLimit(verified, { ...premises, cell_temperature_c: 65 })).toMatchObject({
        status: 'unresolved',
        reason: 'member_discharge_rating_outside_scope',
        maximum_bus_w: 0,
      });
    } finally {
      await rm(destinationRoot, { recursive: true });
    }
  });
  it('composes only published paths whose exact port domains and directions agree', async () => {
    const prepareConverter = (
      output?: string,
      heading = 'WC-11',
      portRatings: readonly (readonly [string, string])[] = [],
    ) =>
      prepareHtmlProduct(
        'WC-11',
        'WC-11',
        [
          ['DC conversion path regulated', 'From supply to load; isolated'],
          ['DC conversion path regulated: operating mode', 'Charge'],
          ['DC conversion path regulated: input DC voltage range', '18 to 34 VDC'],
          ['DC conversion path regulated: output DC voltage range', '11 to 15 VDC'],
          ['DC conversion path regulated: input current limit', '10 A'],
          ['DC conversion path regulated: input power limit', '200 W'],
          ['DC conversion path regulated: output current limit', '12 A'],
          ['DC conversion path regulated: output power limit', '120 W'],
          ['DC conversion path regulated: efficiency across the stated operating range', '90 %'],
          ...portRatings,
        ],
        'Fictional Willow Equipment',
        'metadata',
        undefined,
        undefined,
        {
          heading,
          list: [
            ['Product type', 'DC-DC converter'],
            ['DC input port supply', '18 to 34 VDC'],
            ...(output
              ? [[output, output.startsWith('DC') ? '11 to 15 VDC' : '108 to 132 VAC'] as const]
              : []),
          ],
          additional:
            '<section><h2>Accessories</h2><section><h3>Power ports</h3><ul><li>DC output port accessory: 99 VDC</li></ul></section></section>',
        },
      );
    const compatible = await prepareConverter('DC output port load');
    const incompatible = await prepareConverter('AC output port load');
    const withdrawn = await prepareConverter();
    const wrongModel = await prepareConverter('DC output port load', 'Willow Converter (WC-12)');
    const accessory = await prepareConverter(
      'DC output port load',
      'Accessory for Willow Converter (WC-11)',
    );
    expect(compatible.preparation_revision).toBe('engineering-ingestion-contract.v24');
    expect(
      compatible.qualified_facts.some((fact) => fact.metadata.source_label?.endsWith(' accessory')),
    ).toBe(false);
    expect(publicationBindingReview(compatible)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'role',
          scope: 'exact_product',
          candidate_role: 'dc_dc_converter',
        }),
        expect.objectContaining({
          kind: 'physical_port',
          value: 'supply',
          direction: 'input',
          domain: 'dc',
        }),
        expect.objectContaining({
          kind: 'physical_port',
          value: 'load',
          direction: 'output',
          domain: 'dc',
        }),
      ]),
    );
    for (const held of [wrongModel, accessory]) {
      expect(publicationBindingReview(held)).toEqual([]);
      expect(held.bridge.candidate?.component_data.power_paths).toBeUndefined();
    }
    expect(
      compatible.bridge.candidate?.component_data,
      JSON.stringify({
        proposals: compatible.proposals.map(({ target, disposition, provenance }) => ({
          target,
          disposition,
          provenance,
        })),
        non_projected: compatible.bridge.non_projected,
      }),
    ).toMatchObject({
      capabilities: [
        { id: 'regulated', type: 'dc_to_dc_conversion', port_ids: ['load', 'supply'] },
      ],
      power_paths: [
        {
          id: 'regulated',
          from_port: 'supply',
          to_port: 'load',
          isolated: true,
          dc_conversion: {
            mode: 'charge',
            maximum_input_a: 10,
            maximum_output_w: 120,
            efficiency_fraction: 0.9,
          },
        },
      ],
      ports: [
        { id: 'load', voltage_v: { min: 11, max: 15 } },
        { id: 'supply', voltage_v: { min: 18, max: 34 } },
      ],
    });
    expect(incompatible.bridge.candidate?.component_data).toHaveProperty('ports');
    expect(incompatible.bridge.candidate?.component_data).not.toHaveProperty('power_paths');
    const root = await mkdtemp(join(tmpdir(), 'expedition-dc-ordinary-'));
    try {
      const records = await admitTestProduct(compatible, root, {
        approved_fields: ['ports', 'capabilities', 'power_paths'],
        category: 'other',
        product_role: 'dc_dc_converter',
      });
      const approvedScope = {
        approved_fields: ['ports', 'capabilities', 'power_paths'],
        category: 'other',
        product_role: 'dc_dc_converter',
      } as const;
      const inputRating = ['DC input port supply: maximum operating current', '10 A'] as const;
      const outputRating = ['DC output port load: maximum operating power', '110 W'] as const;
      const positive = await admitTestProduct(
        await prepareConverter('DC output port load', 'WC-11', [inputRating, outputRating]),
        await mkdtemp(join(root, 'both-port-ratings-')),
        approvedScope,
      );
      const withoutOutputRating = await admitTestProduct(
        await prepareConverter('DC output port load', 'WC-11', [inputRating]),
        await mkdtemp(join(root, 'without-output-rating-')),
        approvedScope,
      );
      const selected = (record: ComponentLibraryRecord) =>
        evaluateProductSelection({
          ...verifiedSelectionRequest(),
          corpus: [record],
        });
      const ratingGate = (result: ReturnType<typeof selected>) =>
        result.roles
          .flatMap(({ candidates }) => candidates)
          .flatMap(({ bindings }) => bindings)
          .find(({ witness }) => witness.paths.supply === 'regulated')!
          .gates.find(({ constraint }) => constraint.kind === 'minimum_output_power');
      expect(ratingGate(selected(records.verified))).toMatchObject({
        truth: 'UNKNOWN',
        reason: 'fact_missing',
      });
      expect(ratingGate(selected(positive.verified))).toMatchObject({
        truth: 'YES',
        reason: 'requirement_supported',
      });
      expect(ratingGate(selected(withoutOutputRating.verified))).toMatchObject({
        truth: 'UNKNOWN',
        reason: 'fact_missing',
      });
      expect(
        constructSystemChoices(
          [{ selection: selected(positive.verified) }],
          { mode: 'automatic' },
          recommendationPolicy,
        ).choices,
      ).toHaveLength(1);
      expect(positive.verified.power_paths?.[0]?.dc_conversion?.maximum_output_w).toBe(120);
      expect(positive.verified.ports?.find(({ id }) => id === 'load')?.power_w).toBe(110);
      const source = { id: 'supply', voltage_v: 24, maximum_current_a: 6 };
      const regulated = {
        ...source,
        regulation: { voltage_target_v: 13, stage: 'bulk', reverse_current_blocking: 'confirmed' },
      } as const;
      expect(qualifyDcSource(regulated, positive.verified, 13, 'regulated')).toMatchObject({
        operating_status: 'satisfied',
        output_max_w: 110,
      });
      expect(
        qualifyDcSource({ ...regulated, voltage_v: 35 }, positive.verified, 13, 'regulated')
          ?.operating_status,
      ).toBe('blocked');
      expect(
        qualifyDcSource(regulated, withoutOutputRating.verified, 13, 'regulated')?.operating_status,
      ).toBe('unresolved');
      expect(qualifyDcSource(source, records.unverified, 13, 'regulated')).toBeUndefined();
      expect(qualifyDcSource(source, records.verified, 13, 'regulated')).toMatchObject({
        efficiency: 0.9,
        output_max_w: 120,
        operating_status: 'unresolved',
      });
      expect(
        qualifyDcSource({ ...source, voltage_v: 35 }, records.verified, 13, 'regulated')
          ?.operating_status,
      ).toBe('blocked');
      const withdrawal = await admitTestProduct(
        withdrawn,
        await mkdtemp(join(root, 'withdrawal-')),
        {
          approved_fields: ['ports'],
          category: 'other',
          product_role: 'dc_dc_converter',
        },
      );
      expect(withdrawal.verified.ports?.map(({ id }) => id)).toEqual(['supply']);
      expect(qualifyDcSource(source, withdrawal.verified, 13, 'regulated')).toBeUndefined();
      captureEngineeringProof('owned-list-conversion', {
        review: records.review,
        bindings: publicationBindingReview(compatible),
        operating: qualifyDcSource(source, records.verified, 13, 'regulated'),
        outside_limit: qualifyDcSource(
          { ...source, voltage_v: 35 },
          records.verified,
          13,
          'regulated',
        ),
        withdrawal: withdrawal.review,
        unaffected_port: withdrawal.verified.ports,
        wrong_model_claims: wrongModel.qualified_facts.map((fact) => fact.metadata.source_label),
      });
    } finally {
      await rm(root, { recursive: true });
    }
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
  it('parses a retained PDF Buffer without transferring ownership of its captured bytes', async () => {
    const source = layoutPdfSource({ method: 'aligned' });
    const bytes = Buffer.from(source.body.bytes);
    const original = Buffer.from(bytes);
    const result = await extractPdfDocument({ ...source, body: { bytes } });
    expect(result.blocks.some((block) => block.locator.page === 1)).toBe(true);
    expect(bytes.equals(original)).toBe(true);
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
  it.each([
    ['matching', 30],
    ['wrong_model', null],
    ['wrong_count', null],
    ['other_schedule', null],
  ] as const)(
    'guards the positional match in an ordered PDF current schedule (%s)',
    async (layout, expected) => {
      const result = await prepare({ orderedCurrent: layout });
      if (result.status !== 'review_ready') throw Error('not ready');
      const fact = result.qualified_facts.find(
        ({ qualifier_version }) => qualifier_version === 'pdf-ordered-variant-current.v1',
      );
      expect(fact?.metadata.raw_value ?? null).toBe(expected === null ? null : expected + ' A');
      if (expected !== null) {
        const suggestion = result.proposals.find(
          (p) => p.target === 'electrical.continuous_current_a',
        );
        expect(suggestion).toMatchObject({ disposition: 'unresolved' });
        expect(suggestion?.semantic_assertions?.[0].normalized_value).toBe(expected);
        expect(fact?.evidence).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ role: 'subject', text: 'ORDER-42 / ORDER-99' }),
            expect.objectContaining({ role: 'value', text: '30/40A' }),
          ]),
        );
      }
      expect(result.bridge.projected_proposal_ids).toEqual([]);
    },
  );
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
