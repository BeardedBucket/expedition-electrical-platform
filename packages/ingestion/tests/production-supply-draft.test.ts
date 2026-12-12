import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  evaluateInstalledSourceDrafts,
  replayInstalledSourceDrafts,
  type InstalledSourceDraftScenario,
} from '@expedition/engineering-core/engineering-passport';
import { completeInstalledSystemFixture } from '../../engineering-core/tests/fixtures/whole-system.js';
import {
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

async function prepare(options: { historical?: boolean; supplyNote?: boolean } = {}) {
  const text = `<html><body><main><section><div><table>
  <tr><th>Model</th><th>${model} <sup>(1)</sup> (${part})</th><th>Module Z40 (ORD-440)</th></tr>
  <tr><td>Supply voltage${options.supplyNote ? '<sup>(2)</sup>' : ''}</td><td>${sourceValue}</td><td>12 - 32V DC</td></tr>
  <tr><td colspan="3">Communication ports</td></tr>
  <tr><td>Data port</td><td colspan="2">Two isolated sockets</td></tr>
  <tr><td colspan="3">Accessory T9</td></tr>
  <tr><td>Supply voltage</td><td colspan="2">1 - 5V DC</td></tr>
  </table></div><p>(1) For more information about Module Z20, please visit the product page.</p>
  ${options.supplyNote ? '<p>(2) Only with external regulation.</p>' : ''}
  </section></main><script type="application/ld+json">{"@type":"Organization","name":"${manufacturer}","url":"https://example.test/"}</script></body></html>`;
  const bytes = new TextEncoder().encode(text);
  const result = await prepareProductionIngestReview({
    intake: {
      id: 'synthetic.supply',
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      manufacturer,
      product_model: model,
      manufacturer_part_number: part,
      official_product_uri: url,
    },
    ...(options.historical ? { preparation_revision: 'manufacturer-reconciliation.v1' } : {}),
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
          installed_witness: {
            component_id: record.id,
            model,
            part_number: part,
            hardware_revision: null,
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
    expect(verifiedInstalledCoverageCheck(eligible, expected)?.status).toBe('ELIGIBLE');
    for (const patch of [
      { normalized: { value: { min: 9, max: 60 }, unit: 'V' } },
      { conditions: [{ key: 'temperature', value: 25, unit: 'degC' }] },
      { part_number: 'ORD-440' },
      { component_id: 'fixture.wrong-peer' },
      { requirement: { ...req, conditions: [], mode: 'communications' } },
    ]) {
      const wrong = structuredClone(expected);
      Object.assign(wrong.consumer!.check!.installed_witness!, patch);
      expect(verifiedInstalledCoverageCheck(eligible, wrong)).toBeUndefined();
    }
    const wrong = structuredClone(expected);
    Object.assign(wrong.source, { content_digest: `sha256:${'b'.repeat(64)}` });
    expect(verifiedInstalledCoverageCheck(eligible, wrong)).toBeUndefined();
    const wrongSelector = structuredClone(expected);
    Object.assign(wrongSelector.consumer!.check!, { quantity: 'output_voltage_range' });
    expect(verifiedInstalledCoverageCheck(eligible, wrongSelector)).toBeUndefined();
    expect(bindProductionSupplyDraft(result, 'foreign-proposal', record.id)).toBeUndefined();
  });

  it('preserves the historical mapping and withholds a marked supply restriction', async () => {
    for (const result of [
      await prepare({ historical: true }),
      await prepare({ supplyNote: true }),
    ]) {
      expect(
        result.proposals.some(
          (p) => p.target === supplyTarget && result.bridge.projected_proposal_ids.includes(p.id),
        ),
      ).toBe(false);
    }
  });
});
