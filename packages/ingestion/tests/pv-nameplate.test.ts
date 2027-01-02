import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  authoredSourceInventory,
  composePreparedConsumerDraft,
  prepareProductionIngestReview,
  preparedConsumerGroups,
  validateAuthoredDraftProposal,
} from '../src/index.js';
import { projectAuthoredFunctionalComponent } from '../src/authored-component-projection.js';
import { controllerTerminalScope } from '../src/publication-binding-review.js';
import { sharedModuleReference } from '../src/pdf-module-schedule.js';

const points = [
  ['Maximum Power (Pmax):', '110W'],
  ['Maximum Power Current (Imp):', '5.5A'],
  ['Maximum Power Voltage (Vmp):', '20V'],
  ['Short Circuit Current (Isc):', '6.1A'],
  ['Open Circuit Voltage (Voc):', '25V'],
  ['Weight:', '2.3 kg'],
  ['Dimensions:', '75 x 40 x 2 cm'],
];
const title = '110W Solar Panel';
async function prepare({
  sku = 'XP-121',
  model,
  part,
  name = title,
  rows = points,
  archived = false,
}: {
  sku?: string;
  model?: string;
  part?: string;
  name?: string;
  rows?: string[][];
  archived?: boolean;
} = {}) {
  const uri = 'https://example.test/panel',
    manufacturer = 'Fictional Tools';
  const markup =
    '<html><body><main><h1>' +
    name +
    '</h1><section><h2>Specifications</h2><table>' +
    rows.map(([l, v]) => '<tr><td>' + l + '</td><td>' + v + '</td></tr>').join('') +
    '</table></section></main>' +
    '<script type="application/ld+json">' +
    JSON.stringify({ '@type': 'Product', name, sku, model }) +
    '</script>' +
    '<script type="application/ld+json">' +
    JSON.stringify({ '@type': 'Organization', name: manufacturer, url: 'https://example.test/' }) +
    '</script></body></html>';
  const bytes = new TextEncoder().encode(markup);
  const p = await prepareProductionIngestReview({
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.module',
      manufacturer,
      product_model: 'XP-121',
      official_product_uri: uri,
      ...(part ? { manufacturer_part_number: part } : {}),
    },
    ...(archived ? { preparation_revision: 'engineering-ingestion-contract.v22' as const } : {}),
    adapter: {
      async capture() {
        return {
          status: 'success',
          issues: [],
          source: {
            requested_uri: uri,
            final_uri: uri,
            media_type: 'text/html',
            retrieved_at: '2026-10-08T00:00:00Z',
            response_status: 200,
            body: { bytes, text: markup },
            content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
          },
        };
      },
    },
    policy: {
      max_captured_candidates: 0,
      retention_status: 'retained',
      snapshot_store: {
        async writeSnapshot(_bytes, digest) {
          return { reference: 'snapshot://sha256/' + digest.slice(7), digest };
        },
        async readSnapshot() {
          return bytes.slice();
        },
      },
    },
  });
  if (p.status !== 'review_ready') throw Error('Expected retained module fixture');
  return p;
}

describe('exact SKU module nameplate', () => {
  it('retains the named points in source review without defaulting reference conditions, duty or terminals', async () => {
    for (const rows of [points, points.slice().reverse()]) {
      const p = await prepare({ rows });
      expect(p.preparation_revision).toBe('engineering-ingestion-contract.v24');
      const [g] = preparedConsumerGroups(p);
      expect(g?.ports).toEqual([]);
      expect(g!.ratings.map((r) => r.quantity).sort()).toEqual([
        'mass',
        'pv_imp',
        'pv_isc',
        'pv_pmax',
        'pv_vmp',
        'pv_voc',
      ]);
      const proposal = composePreparedConsumerDraft(
        p,
        {
          expected_job_version: 'fixture',
          group_id: g!.id,
          port_ids: [],
          rating_ids: g!.ratings.map((r) => r.id),
          rationale: 'Review physical mass and preserve the printed points only.',
          withheld_reason: 'No test point, terminal or charging decision.',
        },
        authoredSourceInventory([p]),
      );
      const { draft } = validateAuthoredDraftProposal(proposal, p);
      const published = draft.facts.filter((f) => f.quantity.startsWith('pv_'));
      expect(published).toHaveLength(5);
      expect(
        published.every(
          (f) =>
            f.engineering_use === 'source_support_only' &&
            f.disposition === 'retained_source_fact' &&
            f.unresolved_conditions.length > 0,
        ),
      ).toBe(true);
      const preview = projectAuthoredFunctionalComponent(draft);
      expect(preview.engineering_profile?.pv).toBeUndefined();
      expect(preview.weight_kg).toBe(2.3);
      expect(
        p.proposals
          .filter((r) => r.disposition === 'mapped' && r.target === 'electrical.output_current_a')
          .flatMap((r) => r.semantic_assertions?.map((a) => a.normalized_value) ?? []),
      ).toEqual([5.5]);
    }
  });
  it('rejects an accessory, a different SKU, competing model and incomplete or duplicated electrical schedule', async () => {
    for (const change of [
      { archived: true },
      { sku: 'XP-121A' },
      { model: 'XP-122' },
      { part: 'OTHER' },
      { name: 'Accessory for ' + title },
      { rows: points.slice(1) },
      { rows: [...points, points[0]!] },
    ]) {
      const p = await prepare(change);
      expect(
        preparedConsumerGroups(p)
          .flatMap((g) => g.ratings)
          .filter((r) => r.quantity.startsWith('pv_')),
      ).toEqual([]);
    }
  });
});

it('keeps the printed AM spectrum distinct from a global spectrum and rejects incomplete references', () => {
  const reference = 'STC: Irradiance 990 W/m², Cell Temperature 23 °C, Air Mass AM = 1.5';
  expect(sharedModuleReference(reference)).toEqual({
    irradiance: 990,
    temperature: 23,
    spectrum: 'AM 1.5',
  });
  expect(sharedModuleReference(reference + 'G')?.spectrum).toBe('AM 1.5G');
  expect(sharedModuleReference(reference.replace('23 °C', '23 °F'))).toBeUndefined();
  expect(sharedModuleReference(reference.replace('990', '0'))).toBeUndefined();
  expect(sharedModuleReference(reference + ', per another model')).toBeUndefined();
});

it('requires the exact controller cover and independently named pairs, without manufacturing load terminals', () => {
  const cover = [
    'For models:',
    'CC-312:',
    'Solar Charge Controllers with Maximum Power Point Tracking',
    'CC (All models) manual, revision 2.0',
  ];
  const instructions = [
    'Connecting the solar panel',
    'Connect the solar panel to the PV+ and PV- terminals.',
    'Connecting the battery',
    'Connect the battery to the B+ and B- terminals.',
  ];
  const scope = (lines: string[], model = 'CC-312') =>
    controllerTerminalScope(
      [...cover, ...lines].map((text, i) => ({
        text,
        locator: '/pdf/page/' + (i < cover.length ? 1 : 3) + '/text/' + i,
      })),
      model,
    )?.terminals.map((t) => t.id);
  expect(scope(instructions)).toEqual(['charge_controller.input', 'charge_controller.battery']);
  expect(scope(instructions, 'CC-312A')).toBeUndefined();
  expect(scope([...instructions, 'Only for CC-312A'])).toEqual([]);
  expect(scope(instructions.map((t) => t.replace('B-', 'PV-')))).toEqual([
    'charge_controller.input',
  ]);
  expect(scope(instructions.map((t) => t.replace('B+ and B-', 'PV+ and PV-')))).toEqual([]);
});
