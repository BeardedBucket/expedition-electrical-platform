import { previewPreparedDesign } from '../src/index.js';
import {
  evaluateFunctionalEngineering,
  currentFunctionalRatingContext,
} from '../../engineering-core/src/functional-engineering-evaluation.js';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { prepareProductionIngestReview, publicationBindingReview } from '../src/index.js';

async function prepare(model: string, body: string, retained = false) {
  const uri = 'https://fixture.example.test/publication';
  const text = `<!doctype html><html><head><title>Product publication</title></head><body>
    <main>${body}</main>
    <script type="application/ld+json">{"@type":"Organization","name":"Fictional Equipment","url":"https://fixture.example.test"}</script>
    </body></html>`;
  const bytes = new TextEncoder().encode(text);
  const result = await prepareProductionIngestReview({
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.ownership',
      manufacturer: 'Fictional Equipment',
      product_model: model,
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
            retrieved_at: '2026-12-23T00:00:00Z',
            response_status: 200,
            body: { bytes, text },
            content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
          },
        };
      },
    },
    ...(retained ? { preparation_revision: 'engineering-ingestion-contract.v24' as const } : {}),
    policy: {
      ...(retained
        ? {
            retention_status: 'retained' as const,
            snapshot_store: {
              async writeSnapshot(_data: Uint8Array, digest: string) {
                return { reference: 'snapshot://sha256/' + digest.slice(7), digest };
              },
              async readSnapshot() {
                return bytes.slice();
              },
            },
          }
        : {}),
      max_captured_candidates: 0,
      now: () => '2026-12-23T00:00:00Z',
    },
  });
  if (result.status !== 'review_ready') throw Error('Fixture preparation failed');
  return result;
}

describe('HTML publication ownership in ordinary preparation', () => {
  const ports = '<h3>Power ports</h3><ul><li>DC output port load: 11 to 15 VDC</li></ul>';
  const other = ports.replace('11 to 15', '25 to 35');
  const list = (heading: string, specification = ports) =>
    `<section><h2>${heading}</h2><section>${specification}</section></section>`;

  it('rejects a sibling branch and conflicting nested ownership', async () => {
    for (const html of [
      list('Model WC-12 only'),
      list('Model WC-12 only', '<h3>Model WC-11</h3><section>' + ports + '</section>'),
      list('Applicable to the WC-12 conversion unit'),
    ]) {
      const result = await prepare('WC-11', '<h1>WC-11</h1>' + html);
      expect(
        result.document_extractions[0].blocks.some((b) => b.content?.includes('11 to 15 VDC')),
      ).toBe(true);
      expect(result.qualified_facts).toEqual([]);
      expect(result.proposals).toEqual([]);
      expect(publicationBindingReview(result)).toEqual([]);
      expect(result.bridge.candidate).toBeUndefined();
    }
  });

  it('uses the exact adjacent owner and treats shared headings as unresolved evidence', async () => {
    const result = await prepare(
      'WC-11',
      '<h1>WC-11</h1>' + list('Model WC-12', other) + list('Model WC-11'),
    );
    expect(result.qualified_facts.map(({ metadata }) => metadata.raw_value)).toEqual([
      '11 to 15 VDC',
    ]);
    expect(
      result.qualified_facts[0].evidence?.find(({ role }) => role === 'subject'),
    ).toMatchObject({
      text: 'Model WC-11',
      locator: { path: 'root/html[1]/body[1]/main[1]/section[2]/h2[1]' },
    });
    expect(result.bridge.candidate?.component_data.ports).toMatchObject([
      { id: 'load', voltage_v: { min: 11, max: 15 } },
    ]);
    const shared = await prepare('WC-11', '<h1>WC-11</h1>' + list('Models WC-11 and WC-12'));
    expect(shared.qualified_facts[0]).toMatchObject({ qualification_state: 'ambiguous' });
    expect(shared.bridge.projected_proposal_ids).toEqual([]);
  });

  const base =
    'This DC-AC inverter converts 24 V DC to 500 W of pure sine-wave AC power at 120 V, 60 Hz.';
  const card = (description: string, model = 'FF-711') =>
    `<section><h1>500 W Inverter</h1><div><h2>${model}</h2></div><div><p>${description}</p></div></section>`;
  const ratings = (result: Awaited<ReturnType<typeof prepare>>) =>
    result.proposals
      .flatMap(({ semantic_assertions }) =>
        (semantic_assertions ?? []).map((a) => [a.target, a.normalized_value, a.normalized_unit]),
      )
      .sort();

  it.each([
    base.replace('This', 'The'),
    base.replace('500 W', '500W'),
    base.replace('V, 60 Hz', 'V at 60 Hz'),
  ])('keeps equivalent conversion wording and its literal passage: %s', async (variant) => {
    const first = await prepare('FF-711', card(base) + card(base));
    const both = await prepare('FF-711', card(base) + card(variant));
    expect(ratings(both)).toEqual(ratings(first));
    expect(ratings(both)).toHaveLength(4);
    for (const fact of both.qualified_facts)
      expect(fact.evidence).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'context',
            text: variant.slice(0, -1),
            locator: expect.objectContaining({
              path: 'root/html[1]/body[1]/main[1]/section[2]/div[2]/p[1]',
            }),
          }),
        ]),
      );
    expect(both.bridge.projected_proposal_ids).toEqual([]);
  });

  it('keeps duties, units, subjects and conflicting declarations separate', async () => {
    const peak = base.replace('500 W', '500 W peak');
    const exact = await prepare('FF-711', card(peak) + card(peak));
    expect(ratings(exact)).toHaveLength(4);
    expect(
      exact.proposals.find((p) => p.target === 'electrical.rated_power_w')?.semantic_assertions?.[0]
        .qualifiers.rating_basis,
    ).toBe('peak');
    for (const competing of [
      card(peak),
      card(base.replace('500 W', '500 VA')),
      card(base.replace('This DC-AC inverter', 'The connected DC-AC inverter')),
      card(base, 'FF-712'),
      card(base.replace('500 W', '900 W')),
      card(base.replace('pure sine-wave ', '')),
    ]) {
      const result = await prepare('FF-711', card(base) + competing);
      expect(result.qualified_facts).toEqual([]);
      expect(result.bridge.projected_proposal_ids).toEqual([]);
    }
  });
});

describe('monitor supply schedule', () => {
  const html =
    '<div><h1>Lab XY-9 Battery Monitor</h1></div><div><h3>Specifications</h3><p>Supply voltage</p><p>XY-9 12V 8 – 16 Volts DC</p><p>XY-9 24V 16 – 32 Volts DC</p><p>Supply current 1.5 milliamps</p><p>Shunt 100 AMPS</p></div>';
  it('retains two distinct voltage variants and the supply draw without granting maximum duty', async () => {
    const p = await prepare('Lab XY-9', html);
    const rows = p.proposals
      .filter((f) => f.disposition === 'mapped')
      .flatMap((q) => q.semantic_assertions ?? []);
    expect(rows.map((r) => r.normalized_value)).toEqual(
      expect.arrayContaining([{ min: 8, max: 16 }, { min: 16, max: 32 }, 0.0015]),
    );
    expect(rows).toHaveLength(3);
    expect(
      rows.every((r) => r.qualifiers.direction === 'input' && !r.qualifiers.rating_basis),
    ).toBe(true);
  });
  it('keeps a proposed monitor variant distinct from applied DC voltage and sense wiring', async () => {
    const p = await prepare('Lab XY-9', html, true);
    const result = previewPreparedDesign(p);
    const record = result.alternatives[0]?.record;
    expect(
      result.groups[0]?.ratings.map((r) => r.conditions),
      JSON.stringify(result.evidence.pending_meanings),
    ).toEqual(
      expect.arrayContaining([
        [{ key: 'supply_variant_v', value: 12, unit: 'V' }],
        [{ key: 'supply_variant_v', value: 24, unit: 'V' }],
      ]),
    );
    if (!record) throw Error(JSON.stringify(result.alternatives));
    expect(record.verification_status).toBe('unverified');
    const retained = record.engineering_profile!.source_specification!.facts.find(
      (f) => f.normalized.value === 0.0015,
    );
    expect(retained?.engineering_use).toBe('source_support_only');
    expect(retained?.scope?.restrictions[0]?.reason).toBe('unsupported_use');
    expect(
      record.engineering_profile?.property_bindings?.some((b) => b.fact_id === retained?.id),
    ).toBe(false);
    function apply(variant?: number) {
      const result = evaluateFunctionalEngineering(
        currentFunctionalRatingContext({
          version: 'functional-engineering.v2',
          uses: [
            {
              id: 'unit',
              instance_id: 'monitor',
              function_id: 'function.monitor',
              mode: 'supply',
              input_voltage_v: 15,
              direction: 'forward',
              conditions: variant ? [{ key: 'supply_variant_v', unit: 'V', value: variant }] : [],
            },
          ],
          connections: [],
        }),
        [{ id: 'monitor', component_id: record!.id }],
        [record!],
      );
      return result.checks.find((c) => c.id === 'unit.input_voltage')?.truth;
    }
    expect(apply(12)).toBe('YES');
    expect(apply(24)).toBe('NO');
    expect(apply()).toBe('UNKNOWN');
  });
  it('withholds conflicting variants, other models, unrelated groups and duplicate supply labels', async () => {
    for (const source of [
      html.replace('XY-9 24V', 'XY-8 24V'),
      html.replace('24V', '12V'),
      html.replace('Shunt 100 AMPS', 'Supply current 100 A'),
      html.replace('Specifications', 'Accessories'),
      html.replace('XY-9 Battery', 'XY-90 Battery'),
    ]) {
      const p = await prepare('Lab XY-9', source);
      expect(p.qualified_facts.filter((f) => f.qualifier_version === 'printed-supply.v1')).toEqual(
        [],
      );
    }
  });
});
