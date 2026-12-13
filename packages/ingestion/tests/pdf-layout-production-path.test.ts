import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import {
  prepareProductionIngestReview,
  buildProductionSemanticProposals,
  buildDocumentExtractionArtifact,
  buildProductionProductCandidate,
  extractPdfDocument,
  qualifyDocumentExtraction,
  reconcileQualifiedFactsForWholeIntake,
  replaySemanticAssertion,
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
