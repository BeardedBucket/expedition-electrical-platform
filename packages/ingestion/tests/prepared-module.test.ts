import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  qualifyEngineeringProperty,
  type ComponentLibraryRecord,
} from '@expedition/engineering-core';
import {
  parseSourceGroundedDraft,
  type SourceGroundedDraft,
  type SourceGroundedFact,
} from '@expedition/engineering-core/source-grounded-draft';
import {
  prepareProductionIngestReview,
  preparedEngineeringRatings,
  bindPreparedEngineeringRatings,
  validateAuthoredDraftProposal,
  preparedConsumerGroups,
  composePreparedConsumerDraft,
  authoredSourceInventory,
  authoredScopeBasis,
} from '../src/index.js';
import { projectAuthoredFunctionalComponent } from '../src/authored-component-projection.js';
import { functionalCheckStatus } from '../../engineering-core/src/engineering-functions.js';
import {
  evaluateFunctionalEngineering,
  currentFunctionalRatingContext,
} from '../../engineering-core/src/functional-engineering-evaluation.js';
import { verifySyntheticRecord } from '../../engineering-core/tests/fixtures/verification.js';
import { captureEngineeringProof } from '../../engineering-core/tests/fixtures/engineering-proof.js';

const model = 'XR4-180LX';
const reference =
  '* Under Standard Test Conditions (STC) of irradiance of 990 W/m², spectrum AM 1.5 and cell temperature of 26°C.';
type Options = {
  model?: string;
  reference?: string;
  conflicting?: boolean;
  noIssuer?: boolean;
  withdrawn?: boolean;
  shifted?: boolean;
  obscured?: boolean;
  reordered?: boolean;
};

/** A complete fictional single-page PDF. Its repeated columns fit inside
 * the wider model suffix line in the standard Helvetica font. No injected
 * extraction blocks, identity assertions or conditions.
 */
function moduleSource(options: Options) {
  let stream = '';
  const put = (x: number, y: number, s: string, size = 7) => {
    const encoded = s
      .replace(/[\\()]/g, '\\$&')
      .replaceAll('°', '\\260')
      .replaceAll('²', '\\262');
    stream += 'BT /F1 ' + size + ' Tf 1 0 0 1 ' + x + ' ' + y + ' Tm (' + encoded + ') Tj ET\n';
  };
  put(36, 740, 'Photovoltaic modules', 15);
  put(36, 700, 'Electrical Data | STC*', 10);
  put(36, 680, 'XR4');
  put(195, 680, options.reordered ? '160LX 200LX 180LX' : '160LX 180LX 200LX', 13);
  if (options.obscured) stream += 'q 1 g 190 674 135 22 re f Q\n';
  const row = (y: number, label: string, values: string[]) => {
    put(36, y, label);
    values.forEach((value, index) => put(195 + 42 * index, y, value));
  };
  row(660, 'Nominal Max. Power (Pmax)', ['160 W', '180 W', '200 W']);
  row(640, 'Opt. Operating Voltage (Vmp)', ['16 V', '18 V', '20 V']);
  row(620, 'Opt. Operating Current (Imp)', ['10 A', '10 A', '10 A']);
  if (!options.withdrawn) row(600, 'Open Circuit Voltage (Voc)', ['20 V', '22 V', '24 V']);
  row(580, 'Short Circuit Current (Isc)', ['10.5 A', '11 A', '12 A']);
  const note = options.reference ?? reference;
  if (note) {
    const [first, last] = note.split(', spectrum ');
    put(options.shifted ? 58 : 36, 550, first + (last ? ',' : ''), 6);
    if (last) put(36, 542, 'spectrum ' + last, 6);
  }
  if (options.conflicting) put(36, 514, reference.replace('990', '810'), 4);
  put(36, 380, 'See the Fixture Limited Warranty Statement.');
  put(36, 350, 'Contact your local Fixture sales representative.');
  if (!options.noIssuer)
    put(
      36,
      320,
      'Ridge Tools, LLC reserves the right to revise this data sheet without prior notice.',
    );
  put(36, 260, 'Ridge Tools, LLC');
  put(36, 245, 'Industrial Park, www.ridgetools.test, desk@ridgetools.test');
  put(36, 225, 'Mar. 2023. All rights reserved, PV Module Product Datasheet V4.1');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += index + 1 + ' 0 obj\n' + object + '\nendobj\n';
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  const xref = pdf.length;
  pdf +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets.join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
    xref +
    '\n%%EOF\n';
  const bytes = new TextEncoder().encode(pdf);
  const uri = 'https://static.ridgetools.test/modules.pdf';
  return {
    requested_uri: uri,
    final_uri: uri,
    response_status: 200,
    media_type: 'application/pdf',
    retrieved_at: '2026-10-23T09:12:00Z',
    body: { bytes },
    content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
  };
}

async function prepare(options: Options = {}) {
  const source = moduleSource(options);
  const snapshots = new Map<string, Uint8Array>();
  const result = await prepareProductionIngestReview({
    intake: {
      schema_version: '1.0',
      artifact_kind: 'product_intake',
      id: 'fixture.module',
      manufacturer: 'Fixture',
      product_model: options.model ?? model,
      official_product_uri: source.final_uri,
    },
    adapter: {
      async capture() {
        return { status: 'success', issues: [], source };
      },
    },
    policy: {
      max_captured_candidates: 0,
      retention_status: 'retained',
      snapshot_store: {
        async writeSnapshot(bytes, digest) {
          const reference = 'snapshot://sha256/' + digest.slice(7);
          snapshots.set(reference, bytes.slice());
          return { reference, digest };
        },
        async readSnapshot(reference) {
          return snapshots.get(reference)!.slice();
        },
      },
    },
  });
  if (result.status !== 'review_ready') throw Error('Expected a prepared synthetic module');
  return result;
}

type Prepared = Awaited<ReturnType<typeof prepare>>;
const choices = (p: Prepared) =>
  preparedEngineeringRatings(p).map((row) => ({
    fact_id: row.id,
    interpretation: {
      scope: 'pv_reference' as const,
      rationale:
        'The fictional module heading, exact column and shared STC footnote apply to this generating measurement.',
    },
  }));

// Choose only what the ordinary operator can see. The sheet title supports
// the source function but no fitted terminal identity.
function proposal(p: Prepared) {
  const groups = preparedConsumerGroups(p);
  if (groups.length !== 1) throw Error('Expected one fictional publication');
  const [group] = groups;
  const review = composePreparedConsumerDraft(
    p,
    {
      expected_job_version: 'fixture.review',
      group_id: group!.id,
      rating_ids: group!.ratings.map((r) => r.id),
      port_ids: [],
      rationale: 'The shared test note and exact column belong to the stated photovoltaic module.',
      withheld_reason: 'Short circuit terminal attribution remains a separate question.',
    },
    authoredSourceInventory([p], [], authoredScopeBasis),
  );
  parseSourceGroundedDraft(review.draft);
  return validateAuthoredDraftProposal(review, p);
}

// The receiver is a project-authored consumer control with its own source.
// Its absolute limit never participates in deciding the module's Voc.
function controller(ceiling?: number, logical = false) {
  const statement =
    'Fixture charge controller with MPPT. Maximum input Voc 22 V.' +
    (ceiling === undefined
      ? ''
      : (logical
          ? ' Sole solar charging input. Maximum array Isc '
          : ' Tracker input function.input belongs to tracker. Maximum array Isc ') +
        ceiling +
        ' A.');
  const source: SourceGroundedDraft['sources'][number] = {
    id: 'fixture.receiver.source',
    publisher: 'Fixture',
    model: 'Control',
    url: 'https://example.test/receiver',
    document_revision: null,
    identity_locator: 'Controller statement',
    retrieved_at: '2026-10-23T09:12:00Z',
    content_digest: 'sha256:' + createHash('sha256').update(statement).digest('hex'),
    rights: 'metadata_and_limited_facts_only',
    redistribution_grant: 'not_established',
  };
  const role: SourceGroundedFact = {
    id: 'fixture.mppt.role',
    quantity: 'supported_function',
    basis: 'descriptive',
    mode: 'all',
    direction: 'none',
    electrical_domain: 'none',
    original: { value: 'mppt', unit: 'text', presentation: 'authored_summary' },
    normalized: { value: 'mppt', unit: 'text' },
    normalization: 'identity',
    source_id: source.id,
    context_digest: source.content_digest,
    locator: 'Controller statement',
    conditions: [],
    unresolved_conditions: [],
    disposition: 'retained_source_fact',
  };
  const limit: SourceGroundedFact = {
    ...role,
    id: 'fixture.receiver.limit',
    quantity: 'max_input_voc',
    basis: 'absolute',
    direction: 'input',
    electrical_domain: 'dc',
    disposition: 'typed_consumer',
    original: { value: '22', unit: 'V', presentation: 'source_literal' },
    normalized: { value: 22, unit: 'V' },
  };
  const projected = projectAuthoredFunctionalComponent({
    version: 'source-grounded-draft.v2',
    authority: 'codex_prepared_unreviewed',
    product: {
      id: 'fixture.receiver',
      manufacturer: source.publisher,
      model: source.model,
      manufacturer_part_number: null,
      hardware_revision: null,
    },
    intended_use: statement,
    sources: [source],
    facts: [
      logical
        ? {
            ...role,
            scope: {
              version: 'source-scope.v1',
              use: 'declared',
              electrical_interface: 'charge_controller.input',
              explanations: [],
              restrictions: [],
            },
          }
        : role,
      limit,
      ...(ceiling === undefined
        ? []
        : [
            {
              ...limit,
              id: 'fixture.receiver.isc',
              quantity: 'max_input_isc',
              original: { ...limit.original, value: String(ceiling), unit: 'A' },
              normalized: { value: ceiling, unit: 'A' },
            },
          ]),
    ],
    holds: [],
  });
  if (ceiling !== undefined && !logical)
    projected.engineering_profile!.trackers = [
      {
        id: 'tracker',
        terminal_ids: ['function.input'],
        grouping_status: 'source_supported',
        evidence_ids: [role.id],
      },
    ];
  return projected;
}

function checkString(
  draft: SourceGroundedDraft,
  spectrum = 'AM 1.5',
  verified = true,
  ceiling?: number,
  scope?: 'logical' | 'wrong-port' | 'without-factor',
) {
  const panel = projectAuthoredFunctionalComponent(draft);
  const receiver = controller(ceiling, !!scope);
  const context = currentFunctionalRatingContext({
    version: 'functional-engineering.v2',
    uses: [
      {
        id: 'receiver',
        instance_id: 'ctrl',
        function_id: receiver.engineering_profile!.functional_model!.functions[0]!.id,
        conditions: [],
      },
    ],
    arrays: [
      {
        id: 'array',
        controller_use_id: 'receiver',
        ...(ceiling === undefined || scope === 'without-factor'
          ? {}
          : {
              current_upper_factors: {
                isc: 1,
                imp: 1,
                rationale: 'Fictional comparison at the exact published test point.',
              },
            }),
        cell_temperature_c: 26,
        irradiance_w_m2: 990,
        spectrum,
        strings: [
          {
            id: 'one',
            module_instance_ids: ['module'],
            tracker_id: 'tracker',
            terminal_id: scope === 'wrong-port' ? 'function.other' : 'function.input',
          },
        ],
      },
    ],
  });
  const catalog: ComponentLibraryRecord[] = [panel, receiver].map((record) =>
    verified
      ? verifySyntheticRecord({ ...record, verification_status: 'verified' as const })
      : record,
  );
  const result = evaluateFunctionalEngineering(
    context,
    [
      { id: 'module', component_id: panel.id },
      { id: 'ctrl', component_id: receiver.id },
    ],
    catalog,
  );
  const byId = (id: string) => result.checks.find((c) => c.id === id)!;
  const voc = byId('array.tracker.string0.absolute_voc');
  return {
    voc,
    status: functionalCheckStatus(voc, result.version),
    budget: byId('array.power_budget'),
    isc: byId('array.whole_input_isc'),
    grouping: byId('array.tracker.grouping'),
  };
}

describe('fictional PV module through ordinary preparation, binding and functional evaluation', () => {
  it('keeps one reference set, exact issuer and measured values with Isc separate from the ordinary output-current target', async () => {
    const p = await prepare();
    const rows = preparedEngineeringRatings(p);
    expect(p.bridge.projected_proposal_ids).toHaveLength(4);
    expect(
      p.proposals.find((item) => item.disposition === 'unresolved')?.semantic_assertions?.[0]
        ?.review_required_reasons,
    ).toContainEqual(expect.stringContaining('short-circuit'));
    expect(rows).toHaveLength(5);
    const conditions = [
      { key: 'module_temperature_c', unit: 'degC', value: 26 },
      { key: 'irradiance_w_m2', unit: 'W/m2', value: 990 },
      { key: 'spectrum', unit: 'text', value: 'AM 1.5' },
    ];
    for (const row of rows) {
      expect(row.meaning).toMatchObject({
        mode: 'pv_reference',
        review: 'pv_reference',
        basis: 'measurement',
        direction: 'output',
        domain: 'dc',
        conditions,
      });
      expect(row.question).toContain('irradiance');
      expect(row.evidence.some((e) => e.role === 'qualifier' && e.text === reference)).toBe(true);
      expect(() => bindPreparedEngineeringRatings(p, [{ fact_id: row.id }])).toThrow('irradiance');
    }
    const receipt = proposal(p);
    const { facts, sources } = receipt.draft;
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({
      publisher: 'Ridge Tools, LLC',
      issuer_binding: { manufacturer: 'Fixture' },
      document_revision: 'Mar. 2023. All rights reserved, PV Module Product Datasheet V4.1',
    });
    const typed = facts.filter((f) => f.disposition === 'typed_consumer');
    expect(typed).toHaveLength(8);
    expect(Object.fromEntries(typed.map((f) => [f.quantity, f.normalized.value]))).toEqual({
      pv_voc: 22,
      pv_pmax: 180,
      pv_vmp: 18,
      pv_imp: 10,
      pv_isc: 11,
      reference_module_temperature: 26,
      reference_irradiance: 990,
      reference_spectrum: 'AM 1.5',
    });
    for (const f of typed) {
      expect(f.conditions).toEqual(f.quantity.startsWith('pv_') ? conditions : []);
      expect(qualifyEngineeringProperty(f, 'functional-v1').typed).toBe(true);
    }
    const wrongEdition = structuredClone(receipt);
    wrongEdition.draft.sources[0]!.document_revision = 'Another edition';
    expect(() => validateAuthoredDraftProposal(wrongEdition, p)).toThrow();
    const relabelled = structuredClone(receipt);
    delete relabelled.draft.sources[0]!.issuer_binding;
    relabelled.draft.sources[0]!.publisher = p.intake.manufacturer;
    expect(() => validateAuthoredDraftProposal(relabelled, p)).toThrow(
      'retained publication issuer',
    );
    const wrongLocator = structuredClone(receipt);
    const terms = p.document_extractions[0]!.blocks.find(
      (b) => b.kind === 'text_block' && b.content?.includes('Limited Warranty Statement.'),
    );
    wrongLocator.draft.sources[0]!.issuer_binding!.publisher_locator = terms!.locator.path!;
    expect(() => validateAuthoredDraftProposal(wrongLocator, p)).toThrow();
    const duplicate = choices(p)[0]!;
    expect(() => bindPreparedEngineeringRatings(p, [duplicate, duplicate])).toThrow('Duplicate');
    const reversed = bindPreparedEngineeringRatings(p, choices(p).reverse());
    const shared = typed.filter((f) => f.quantity.startsWith('reference_'));
    expect(reversed.sources).toEqual(sources);
    expect(reversed.proofs).toHaveLength(6);
    expect(
      bindPreparedEngineeringRatings(p, [duplicate]).facts.filter((f) =>
        f.quantity.startsWith('reference_'),
      ),
    ).toEqual(shared);
    for (const decision of reversed.decisions)
      expect(decision.reference_fact_ids).toEqual(shared.map((f) => f.id));
    const provisional = checkString(receipt.draft, 'AM 1.5', false);
    expect(provisional.status).toBe('unresolved');
    const current = checkString(receipt.draft);
    expect(current).toMatchObject({
      status: 'satisfied',
      voc: { truth: 'YES', inputs: { actual_voc: 22, limit: 22 } },
      budget: { truth: 'UNKNOWN' },
      isc: { truth: 'UNKNOWN' },
    });
    expect(current.voc.fact_ids).toEqual(
      expect.arrayContaining(
        typed
          .filter((f) => f.quantity === 'pv_voc' || f.quantity.startsWith('reference_'))
          .map((f) => f.id),
      ),
    );
    const differentSpectrum = checkString(receipt.draft, 'AM 1.5G');
    expect(differentSpectrum.status).toBe('unresolved');
    const exercise = (at: number, omit = false) =>
      checkString(
        {
          ...receipt.draft,
          facts: receipt.draft.facts.filter((f) => !omit || f.quantity !== 'pv_isc'),
        },
        'AM 1.5',
        true,
        at,
      );
    const currentChecks = {
      matched: exercise(11),
      exceeded: exercise(10),
      withdrawn: exercise(11, true),
      restored: exercise(11),
    };
    expect(currentChecks.matched.isc.truth).toBe('YES');
    expect(currentChecks.exceeded.isc.truth).toBe('NO');
    expect(currentChecks.withdrawn.isc.truth).toBe('UNKNOWN');
    expect(currentChecks.withdrawn.voc.truth).toBe('YES');
    expect(currentChecks.restored).toEqual(currentChecks.matched);
    const ungrouped = {
      boundary: checkString(receipt.draft, 'AM 1.5', true, 11, 'logical'),
      over: checkString(receipt.draft, 'AM 1.5', true, 10, 'logical'),
      foreign: checkString(receipt.draft, 'AM 1.5', true, 10, 'wrong-port'),
      noFactor: checkString(receipt.draft, 'AM 1.5', true, 10, 'without-factor'),
      withdrawn: checkString(
        { ...receipt.draft, facts: receipt.draft.facts.filter((f) => f.quantity !== 'pv_pmax') },
        'AM 1.5',
        true,
        11,
        'logical',
      ),
    };
    expect(Object.values(ungrouped).map((c) => c.isc.truth)).toEqual([
      'YES',
      'NO',
      'UNKNOWN',
      'UNKNOWN',
      'UNKNOWN',
    ]);
    for (const c of Object.values(ungrouped)) {
      expect(c.grouping.truth).toBe('UNKNOWN');
      expect(c.budget.truth).toBe('UNKNOWN');
    }
    captureEngineeringProof('prepared-module-reference', {
      ungrouped,
      currentChecks,
      rows,
      receipt,
      provisional,
      current,
      differentSpectrum,
    });
  });
  it('does not let a covered model axis authorize Voc or Isc', async () => {
    const masked = await prepare({ obscured: true });
    expect(
      preparedEngineeringRatings(masked).filter((r) => /^pv_/.test(r.meaning.quantity)),
    ).toEqual([]);
    expect(
      masked.document_extractions[0]?.diagnostics?.some((d) => d.code === 'unverified_rendering'),
    ).toBe(true);
    const moved = proposal(await prepare({ reordered: true }));
    expect(checkString(moved.draft)).toMatchObject({
      status: 'blocked',
      voc: { inputs: { actual_voc: 24, limit: 22 } },
    });
    expect(moved.draft.facts.find((f) => f.quantity === 'pv_isc')?.normalized.value).toBe(12);
  });
  it('keeps sibling, withdrawal and reference failures distinct', async () => {
    const sibling = proposal(await prepare({ model: 'XR4-200LX' }));
    const exceeded = checkString(sibling.draft);
    expect(exceeded).toMatchObject({
      status: 'blocked',
      voc: { inputs: { actual_voc: 24, limit: 22 } },
    });
    const withdrawn = proposal(await prepare({ withdrawn: true }));
    const missing = checkString(withdrawn.draft);
    expect(missing).toMatchObject({ status: 'unresolved', voc: { truth: 'UNKNOWN' } });
    expect(
      withdrawn.draft.facts
        .filter((f) => f.quantity.startsWith('pv_'))
        .map((f) => f.quantity)
        .sort(),
    ).toEqual(['pv_imp', 'pv_isc', 'pv_pmax', 'pv_vmp']);
    const withheld = [];
    for (const defect of [
      { model: 'XR4-180L' },
      { noIssuer: true },
      { reference: '' },
      { shifted: true },
      { conflicting: true },
      { reference: reference.replace('cell temperature', 'ambient temperature') },
      { reference: reference.replace('990 W/m²', '990 W') },
    ]) {
      const p = await prepare(defect);
      const rows = preparedEngineeringRatings(p);
      expect(rows, JSON.stringify(defect)).toEqual([]);
      withheld.push({
        defect,
        proposed: p.proposals.length,
        projected: p.bridge.projected_proposal_ids,
        rows,
      });
    }
    captureEngineeringProof('prepared-module-controls', { exceeded, missing, withheld });
  });
});

// The integration tests reconstruct several complete passports in one test.
// One minute is a test runner budget for cold Windows schema and module loading,
// with no time-dependent engineering behavior or automatic retry.
describe('ordinary proposed design from a source inventory', () => {
  const reference = { cell_temperature_c: 26, irradiance_w_m2: 990, spectrum: 'AM 1.5' };
  const current_upper_factors = {
    isc: 1,
    imp: 1,
    rationale: 'Exact fictional reference comparison only.',
  };
  async function run(
    ceiling: number,
    options: {
      noFactor?: boolean;
      noDriver?: boolean;
      withdraw?: number[];
      strings?: number[];
      noPower?: boolean;
      unrelated?: boolean;
      noPath?: boolean;
      voc?: number;
      ambient?: number;
    } = {},
  ) {
    const { previewPreparedDesign } = await import('../src/prepared-design-preview.js');
    const { proposeElectricalDesign } =
      await import('../../engineering-core/src/recommendation.js');
    const p = await prepare();
    const panel = previewPreparedDesign(p, options.noPower ? ['pv_pmax'] : []).alternatives[0]!;
    if (!('record' in panel) || !panel.record) throw Error('Expected preview');
    const receiver = controller(ceiling, true);
    if (options.noPath) receiver.power_paths = [];
    if (options.voc) {
      const original = receiver.engineering_profile!.source_specification!;
      const scoped = projectAuthoredFunctionalComponent({
        ...original,
        facts: original.facts.map((f) =>
          f.quantity === 'max_input_voc'
            ? { ...f, conditions: [{ key: 'ambient_temperature_c', unit: 'degC', value: 18 }] }
            : f,
        ),
      });
      Object.assign(receiver, scoped);
    }
    const input = {
      design: {
        schema_version: '2.0.0' as const,
        assumptions: [],
        requirements: {
          id: 'test.design',
          fixed_house_voltage_v: 24,
          storage: { required: false },
          loads: [],
          charging_sources: [
            {
              id: 'roof',
              kind: 'solar' as const,
              domain: { kind: 'pv_dc' as const },
              required_output_power_w: 100,
            },
          ],
        },
      },
      equipment: [
        { id: 'source', record: panel.record },
        ...(options.noDriver ? [] : [{ id: 'driver', record: receiver }]),
      ],
      fixed: options.unrelated ? { solar_charge_control: 'source' } : {},
      role_operations: {
        solar_charge_control: {
          mode: 'charging',
          conditions: [],
          ...(options.voc ? { array_open_circuit_v: options.voc } : {}),
          ...(options.ambient
            ? { temperature_c: options.ambient, temperature_point: 'ambient' as const }
            : {}),
        },
      },
      solar: {
        module: 'source',
        strings: options.strings ?? [1],
        ...(options.withdraw ? { without_power: options.withdraw } : {}),
        reference: { ...reference, ...(options.noFactor ? {} : { current_upper_factors }) },
      },
    };
    expect(() =>
      proposeElectricalDesign({
        ...input,
        equipment: [...input.equipment, { id: 'second.capture', record: panel.record }],
      }),
    ).toThrow(/Alternative publications/);
    expect(() =>
      proposeElectricalDesign({ ...input, fixed: { solar_charge_control: 'unlisted' } }),
    ).toThrow(/unlisted/);
    const proposal = proposeElectricalDesign(input);
    expect(proposal.authority).toBe('diagnostic_only');
    return proposal.alternatives[0]!;
  }
  it('selects an exact path without a tracker label and keeps the provisional NO visible through assembly', async () => {
    const base = await run(8);
    expect(base.roles[0]?.bindings.map((b) => b.key)).toEqual(['driver']);
    expect(base.roles[0]?.bindings[0]?.witness.interfaces).toEqual({
      dc: 'function.battery',
      input: 'function.input',
    });
    expect(base.choices).toHaveLength(1);
    expect(base.assembled?.status).toBe('unresolved');
    expect(base.assembled?.checks?.find((c) => c.id === 'array.whole_input_isc')?.truth).toBe('NO');
    expect(base.conflicts.map((c) => c.id)).toContain('array.whole_input_isc');
    expect(base.functional_engineering.context.arrays?.[0]?.strings[0]?.tracker_id).toBeNull();
    expect(base.holds.map((h) => h.id)).toContain('pv-circuit:charging.roof:str.two_pole_topology');
    for (const options of [{ noFactor: true }, { noPower: true }]) {
      const after = await run(8, options);
      expect(after.checks.find((c) => c.id === 'array.whole_input_isc')?.truth).toBe('UNKNOWN');
      expect(after.checks.find((c) => c.id === 'array.module.cold_voc')?.truth).toBe('YES');
    }
    expect((await run(8)).checks).toEqual(base.checks);
    expect((await run(15)).checks.find((c) => c.id === 'array.whole_input_isc')?.truth).toBe('YES');
  }, 60000);
  it('does not bypass a wrong project role or missing path, and retains independent source arithmetic', async () => {
    for (const opts of [{ unrelated: true }, { noDriver: true }, { noPath: true }]) {
      const partial = await run(15, { ...opts, strings: [2] });
      expect(partial.assembled).toBeUndefined();
      expect(partial.members).toEqual([]);
      expect(partial.calculations?.find((c) => c.id === 'array.str.voc')?.value).toBe(44);
      expect(partial.checks.find((c) => c.id === 'array.power_budget')?.truth).toBe('UNKNOWN');
    }
  }, 60000);
  it('keeps the array cell reference distinct from the controller ambient and the operating voltage', async () => {
    const test = async (voc: number, ambient?: number) =>
      (await run(15, { voc, ambient })).checks.find((c) => c.id.endsWith('.open_circuit_voltage'))
        ?.truth;
    expect(await test(22, 18)).toBe('YES');
    expect(await test(23, 18)).toBe('NO');
    expect(await test(23, 25)).toBe('UNKNOWN');
    expect(await test(23)).toBe('UNKNOWN');
  }, 60000);
  it('withdraws only the named power point without asserting parallel ownership', async () => {
    const partial = await run(15, { strings: [1, 1], withdraw: [1] });
    const calc = partial.calculations?.map((c) => c.id);
    expect(calc).toContain('array.str2.voc');
    expect(calc).not.toContain('array.str2.pmax');
    expect(partial.checks.filter((c) => c.id.endsWith('.grouping')).map((c) => c.truth)).toEqual([
      'UNKNOWN',
      'UNKNOWN',
    ]);
    expect(partial.checks.find((c) => c.id === 'array.whole_input_isc')?.truth).toBe('UNKNOWN');
    expect(partial.checks.map((c) => c.id)).toContain('array.str2.module1.power_evidence');
  }, 60000);
});
