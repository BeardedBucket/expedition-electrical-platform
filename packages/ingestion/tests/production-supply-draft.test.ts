import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  evaluateInstalledSourceDrafts,
  replayInstalledSourceDrafts,
  type InstalledSourceDraftScenario,
} from '@expedition/engineering-core/engineering-passport';
import { completeInstalledSystemFixture } from '../../engineering-core/tests/fixtures/whole-system.js';
import {
  auditProductionIngestCoverage,
  bindProductionSupplyDraft,
  prepareProductionIngestReview,
  verifiedInstalledCoverageCheck,
  type ExpectedProductionFact,
} from '../src/index.js';

const url = 'https://example.test/specifications';
const manufacturer = 'Example Instruments';
const model = 'Module Z20';
const part = 'ORD-220';
const sourceValue = '9 - 62V DC';
const supplyTarget = 'electrical.input_voltage_range_v';

type Revision = Parameters<typeof prepareProductionIngestReview>[0]['preparation_revision'];
async function prepare(
  options: {
    revision?: Revision;
    supplyNote?: boolean;
    modelOnly?: boolean;
    requestedPart?: string;
    caption?: string;
    tableContext?: string;
    sectionContext?: string;
  } = {},
) {
  const text = `<html><body><main><section><div><table>
  ${options.caption ? `<caption>${options.caption}</caption>` : ''}
  ${
    options.modelOnly
      ? `<tr><th colspan="3">${model}</th></tr>
       <tr><td>Supply voltage</td><td colspan="2">${sourceValue}</td></tr>
       ${options.tableContext ?? ''}`
      : `
  <tr><th>Model</th><th>${model} <sup>(1)</sup> (${part})</th><th>Module Z40 (ORD-440)</th></tr>
  <tr><td>Supply voltage${options.supplyNote ? '<sup>(2)</sup>' : ''}</td><td>${sourceValue}</td><td>12 - 32V DC</td></tr>
  ${options.tableContext ?? ''}
  <tr><td colspan="3">Communication ports</td></tr>
  <tr><td>Data port <sup>(3)</sup></td><td colspan="2">Two isolated sockets</td></tr>
  <tr><td>Volume</td><td colspan="2">8 cm<sup>3</sup></td></tr>
  <tr><td colspan="3">Accessory T9</td></tr>
  <tr><td>Supply voltage</td><td colspan="2">1 - 5V DC</td></tr>
  `
  }
  </table></div>${options.modelOnly ? '' : '<p>(1) For more information about Module Z20, please visit the product page.</p>'}
  ${options.supplyNote ? '<p>(2) Only with external regulation.</p>' : ''}
  ${options.sectionContext ?? ''}
  </section></main><script type="application/ld+json">{"@type":"Organization","name":"${manufacturer}","url":"https://example.test/"}</script></body></html>`;
  const bytes = new TextEncoder().encode(text);
  const result = await prepareProductionIngestReview({
    intake: {
      id: 'synthetic.supply',
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      manufacturer,
      product_model: model,
      manufacturer_part_number: options.requestedPart ?? part,
      official_product_uri: url,
    },
    ...(options.revision ? { preparation_revision: options.revision } : {}),
    adapter: {
      async capture() {
        return {
          status: 'success',
          issues: [],
          source: {
            requested_uri: url,
            final_uri: url,
            media_type: 'text/html',
            retrieved_at: '2026-12-12T00:00:00Z',
            response_status: 200,
            body: { bytes, text },
            content_hash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
          },
        };
      },
    },
    policy: { max_captured_candidates: 0, now: () => '2026-12-12T00:00:00Z' },
  });
  if (result.status !== 'review_ready') throw Error('No synthetic preparation');
  return result;
}

const mappedSupply = (result: Awaited<ReturnType<typeof prepare>>) =>
  result.proposals.find(
    (p) => p.target === supplyTarget && result.bridge.projected_proposal_ids.includes(p.id),
  );

describe('production DC supply draft', () => {
  it('projects only the exact device envelope and feeds the installed evaluator', async () => {
    const result = await prepare();
    const proposal = result.proposals.find((p) => p.target === supplyTarget)!;
    expect(proposal?.proposed_value).toEqual({ min: 9, max: 62 });
    expect(
      result.qualified_facts.some((fact) => fact.metadata.raw_value === 'Two isolated sockets'),
    ).toBe(true);
    expect(result.qualified_facts.some((fact) => fact.metadata.raw_value === '1 - 5V DC')).toBe(
      false,
    );
    const f = completeInstalledSystemFixture();
    const record = f.catalog.find((entry) => entry.id === 'fixture.reduce')!;
    const draft = bindProductionSupplyDraft(result, proposal.id, record.id)!;
    expect(draft.product.manufacturer_part_number).toEqual(part);
    const [fact] = draft.facts;
    Object.assign(record, {
      manufacturer,
      model,
      part_number: part,
      verification_status: 'unverified',
      engineering_profile: {
        schema_version: 'engineering-profile.v1',
        component_id: record.id,
        model,
        manufacturer_revision: null,
        evidence: [],
        source_specification: draft,
      },
    });
    const req = {
      quantity: 'input_voltage_range',
      mode: 'supply',
      direction: 'input',
      electrical_domain: 'dc',
      unit: 'V',
      value: 12,
      predicate: 'within_range',
      conditions: [],
    } as const;
    const evaluate = (value: number, mode = req.mode as string) => {
      const scenario: InstalledSourceDraftScenario = {
        version: 'installed-source-draft-scenario.v1',
        uses: [{ instance_id: 'reduce', requirements: [{ ...req, conditions: [], value, mode }] }],
      };
      return replayInstalledSourceDrafts(
        evaluateInstalledSourceDrafts(f.input, f.catalog, scenario),
      );
    };
    const eligible = evaluate(12);
    expect(eligible.binding.checks[0]).toMatchObject({ status: 'ELIGIBLE', fact_ids: [fact.id] });
    expect(evaluate(72).binding.checks[0].status).toBe('BLOCKED');
    expect(evaluate(12, 'communications').binding.checks[0].status).toBe('UNRESOLVED');
    expect(eligible.binding.status).toBe('UNRESOLVED');
    expect(eligible.passport.result.installation_safety).toBe('not_evaluated');
    const expected: ExpectedProductionFact = {
      id: 'supply',
      source: { uri: url, content_digest: draft.sources[0].content_digest },
      assertion: { text: sourceValue },
      source_label: 'Supply voltage',
      source_value: sourceValue,
      applicability: part,
      semantic: {
        target: supplyTarget,
        value: { min: 9, max: 62 },
        qualifiers: { electrical_domain: 'dc' },
      },
      consumer: {
        name: 'DC supply',
        check: {
          instance_id: 'reduce',
          quantity: 'input_voltage_range',
          source_fact_id: fact.id,
          production_proposal_id: proposal.id,
          installed_witness: {
            component_id: record.id,
            model,
            part_number: part,
            hardware_revision: null,
            locator: fact.locator,
            identity_locator: draft.sources[0].identity_locator,
            mode: 'supply',
            direction: 'input',
            electrical_domain: 'dc',
            original: {
              value: '{"max":62,"min":9}',
              unit: 'V',
              presentation: 'source_value_reconstruction',
              source_literal: sourceValue,
            },
            normalized: { value: { min: 9, max: 62 }, unit: 'V' },
            basis: 'operating',
            conditions: [],
            unresolved_conditions: [],
            requirement: { ...req, conditions: [] },
          },
        },
      },
    };
    expect(verifiedInstalledCoverageCheck(eligible, expected, result)).toMatchObject({
      status: 'ELIGIBLE',
      origin: 'production_candidate',
      lineage: {
        proposal_id: proposal.id,
        candidate_fact_ids: result.bridge.proposal_fact_ids[proposal.id],
      },
    });
    expect(
      auditProductionIngestCoverage(result, [expected], { installedReceipt: eligible }).coverage
        .automatic_consumer,
    ).toEqual({ observed: 1, expected: 1 });
    expect(verifiedInstalledCoverageCheck(eligible, expected)).toBeUndefined();
    const independent = structuredClone(expected);
    const { production_proposal_id: _production, ...independentCheck } =
      independent.consumer!.check!;
    Object.assign(independent.consumer!, { check: independentCheck });
    expect(verifiedInstalledCoverageCheck(eligible, independent, result)?.origin).toBe(
      'independent_replay',
    );
    expect(
      auditProductionIngestCoverage(result, [independent], { installedReceipt: eligible }).coverage
        .automatic_consumer.observed,
    ).toBe(0);
    for (const patch of [
      { normalized: { value: { min: 9, max: 60 }, unit: 'V' } },
      { conditions: [{ key: 'temperature', value: 25, unit: 'degC' }] },
      { part_number: 'ORD-440' },
      { component_id: 'fixture.wrong-peer' },
      { requirement: { ...req, conditions: [], mode: 'communications' } },
      { locator: '/different/supply/row' },
      { identity_locator: '/different/model/header' },
      { mode: 'standby' },
      { direction: 'output' },
      { electrical_domain: 'ac' },
    ]) {
      const wrong = structuredClone(expected);
      Object.assign(wrong.consumer!.check!.installed_witness!, patch);
      expect(verifiedInstalledCoverageCheck(eligible, wrong, result)).toBeUndefined();
    }
    const wrong = structuredClone(expected);
    Object.assign(wrong.source, { content_digest: `sha256:${'b'.repeat(64)}` });
    expect(verifiedInstalledCoverageCheck(eligible, wrong, result)).toBeUndefined();
    const wrongSelector = structuredClone(expected);
    Object.assign(wrongSelector.consumer!.check!, { quantity: 'output_voltage_range' });
    expect(verifiedInstalledCoverageCheck(eligible, wrongSelector, result)).toBeUndefined();
    for (const wrongExpectation of [
      { ...expected, applicability: model },
      { ...expected, assertion: { text: sourceValue, locator: { row: 999 } } },
      { ...expected, semantic: { ...expected.semantic!, qualifiers: { electrical_domain: 'ac' } } },
      {
        ...expected,
        semantic: { ...expected.semantic!, target: 'electrical.output_voltage_range_v' },
      },
      { ...expected, material_context: [{ text: 'Only after warm-up' }] },
    ])
      expect(verifiedInstalledCoverageCheck(eligible, wrongExpectation, result)).toBeUndefined();

    // A genuinely replayed independent draft may use the same source hash and
    // range but cite a different row or carry a different preparation lineage.
    const independentlyAuthored = structuredClone(draft);
    independentlyAuthored.facts[0].locator = '/independently-authored/row';
    record.engineering_profile = {
      ...record.engineering_profile!,
      source_specification: independentlyAuthored,
    };
    const manualReceipt = evaluate(12);
    const manualClaim = structuredClone(expected);
    Object.assign(manualClaim.consumer!.check!.installed_witness!, {
      locator: independentlyAuthored.facts[0].locator,
    });
    expect(manualReceipt.binding.checks[0].status).toBe('ELIGIBLE');
    expect(verifiedInstalledCoverageCheck(manualReceipt, manualClaim, result)).toBeUndefined();
    expect(
      verifiedInstalledCoverageCheck(
        eligible,
        expected,
        await prepare({
          revision: 'qualification-automation.v1',
        }),
      ),
    ).toBeUndefined();
    expect(bindProductionSupplyDraft(result, 'foreign-proposal', record.id)).toBeUndefined();
  });

  it('preserves the historical mapping and withholds a marked supply restriction', async () => {
    for (const result of [
      await prepare({ revision: 'manufacturer-reconciliation.v1' }),
      await prepare({ supplyNote: true }),
    ]) {
      expect(
        result.proposals.some(
          (p) => p.target === supplyTarget && result.bridge.projected_proposal_ids.includes(p.id),
        ),
      ).toBe(false);
    }
  });

  it.each([
    { caption: 'Supply voltage applies only indoors', modelOnly: true },
    { caption: 'Supply voltage applies only indoors' },
    { sectionContext: '<div><ul><li>Use the supply only below 45 °C.</li></ul></div>' },
    {
      tableContext:
        '<tr><td colspan="3">Operating conditions for all specifications: indoors only.</td></tr>',
    },
    { sectionContext: '<div><p>(3) All ratings apply only indoors.</p></div>' },
    { sectionContext: '<div><p>(3) Only indoors.</p><p>(3) Only outdoors.</p></div>' },
  ])('retains material or ambiguous context with a projection hold %s', async (options) => {
    const old = await prepare({ ...options, revision: 'qualification-automation.v1' });
    const current = await prepare(options);
    expect(mappedSupply(old)).toBeDefined();
    expect(mappedSupply(current)).toBeUndefined();
    expect(
      current.qualified_facts.find((fact) => fact.metadata.raw_value === sourceValue),
    ).toMatchObject({
      metadata: {
        alternative_interpretations: expect.arrayContaining([
          'Supply-range source scope or restrictions require review.',
        ]),
      },
    });
  });

  it('clears an independently scoped row note and a separate accessory section', async () => {
    const result = await prepare({
      sectionContext:
        '<div><ul><li>(3) The data connection is for indoor use only.</li></ul></div><section><h2>Accessories</h2><p>Supply voltage applies only indoors for this accessory.</p></section>',
    });
    expect(mappedSupply(result)).toBeDefined();
  });
  it('requires a separate display row to corroborate each model in a named divider', async () => {
    const divider = '<tr><td colspan="3">Screen 10 / Screen 20</td></tr>';
    const display =
      '<tr><td>Display resolution</td><td colspan="2">Screen 10: 800 x 480 Screen 20: 1024 x 600</td></tr>';
    const corroborated = await prepare({ tableContext: divider + display });
    if (corroborated.status !== 'review_ready') throw Error('no preparation');
    expect(mappedSupply(corroborated)).toBeDefined();
    expect(
      corroborated.qualified_facts.some(
        (fact) =>
          fact.qualifier_version?.endsWith('html-supply-applicability.v2') &&
          fact.evidence?.some((item) => item.text === 'Screen 10 / Screen 20'),
      ),
    ).toBe(true);
    const scenarios = [
      { tableContext: divider + display, revision: 'qualification-automation.v2' },
      { tableContext: divider + display.replace('Screen 20:', 'Other 20:') },
      {
        tableContext:
          divider +
          display +
          '<tr><td>Notes</td><td colspan="2">Input voltage depends on ambient conditions.</td></tr>',
      },
      {
        tableContext:
          divider + display.replace('Screen 10:', '<a href="#restriction">Screen 10:</a>'),
      },
    ] satisfies Parameters<typeof prepare>[0][];
    for (const scenario of scenarios) {
      const result = await prepare(scenario);
      if (result.status !== 'review_ready') throw Error('no preparation');
      expect(mappedSupply(result)).toBeUndefined();
    }
  });

  it.each(['UNSUPPORTED-123', model])(
    'retains model authority without attesting the requested code %s',
    async (requestedPart) => {
      const result = await prepare({ modelOnly: true, requestedPart });
      expect(mappedSupply(result)).toBeDefined();
      expect(result.bridge.sources.map((s) => s.product_identity_claim)).toContainEqual({ model });
      expect(
        result.bridge.sources.some((s) => s.product_identity_claim?.manufacturer_part_number),
      ).toBe(false);
      const draft = bindProductionSupplyDraft(
        result,
        mappedSupply(result)!.id,
        'fixture.independent-instance',
      );
      expect(draft?.product).toMatchObject({
        id: 'fixture.independent-instance',
        model,
        manufacturer_part_number: null,
      });
    },
  );
});
