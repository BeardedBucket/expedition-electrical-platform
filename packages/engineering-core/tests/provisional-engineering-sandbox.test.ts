import {
  evaluateCircuitRatingWitness,
  type CircuitRatingWitness,
} from '../src/circuit-rating-witness.js';
import { deriveNativeBatteryUnit } from '../src/battery-power.js';
import { sourcePropertyContract } from '../src/qualified-engineering-properties.js';
import {
  evaluateFunctionalEngineering,
  scopedFunctionalCheckStatus,
} from '../src/functional-engineering-evaluation.js';
import { functionalCheckStatus } from '../src/engineering-functions.js';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, linkSync, rmSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { createProvisionalCatalogReader } from '../src/provisional-catalog-reader.js';
import { describe, expect, it } from 'vitest';
import { prepareFunctionalProduct } from '../src/engineering-functions.js';
import type { ComponentLibraryRecord } from '../src/component-library.js';
import type { SourceGroundedDraft, SourceGroundedFact } from '../src/source-grounded-draft.js';
import {
  createProvisionalEngineeringContext,
  immutableEngineeringSnapshot,
  assertEvaluationContext,
  engineeringPathValue,
  type ProvisionalCatalogDeclaration,
} from '../src/evaluation-authority.js';
import { passportDigest } from '../src/portable-json.js';
import { generateArchitectures } from '../src/architecture-generation.js';
import {
  evaluateProductSelection,
  bindProductSelection,
  serializeProductSelection,
  parseProductSelection,
} from '../src/product-selection.js';
import {
  evaluateInstalledSystem,
  serializeEngineeringPassport,
  parseEngineeringPassport,
} from '../src/engineering-passport.js';
const digest = 'sha256:' + 'a'.repeat(64);
const fact = (
  quantity: string,
  value: SourceGroundedFact['normalized']['value'],
  unit: string,
  extra: Partial<SourceGroundedFact> = {},
): SourceGroundedFact => ({
  id: 'fixture.' + quantity,
  quantity,
  basis: 'operating',
  mode: 'all',
  direction: 'input',
  electrical_domain: 'dc',
  original: {
    value: typeof value === 'object' ? JSON.stringify(value) : String(value),
    unit,
    presentation: 'authored_summary',
  },
  normalized: { value, unit },
  normalization: 'identity',
  source_id: 'fixture',
  locator: 'Project-authored synthetic table',
  context_digest: digest,
  conditions: [],
  unresolved_conditions: [],
  disposition: 'typed_consumer',
  ...extra,
});
function record(kind: string, facts: SourceGroundedFact[]): ComponentLibraryRecord {
  facts = facts.map((f, index) => ({
    ...f,
    id: 'fixture.' + kind + '.' + f.quantity + '.' + index,
  }));
  const draft: SourceGroundedDraft = {
    version: 'source-grounded-draft.v2',
    authority: 'codex_prepared_unreviewed',
    product: {
      id: 'fixture.' + kind,
      manufacturer: 'Project fixture',
      model: kind,
      manufacturer_part_number: null,
      hardware_revision: null,
    },
    intended_use: 'Synthetic conditional engineering regression',
    sources: [
      {
        id: 'fixture',
        url: 'https://example.com/project-fixture',
        publisher: 'Project fixture',
        retrieved_at: '2026-10-18T00:00:00Z',
        content_digest: digest,
        document_revision: null,
        model: kind,
        identity_locator: 'Synthetic fixture',
        rights: 'metadata_and_limited_facts_only',
        redistribution_grant: 'not_established',
      },
    ],
    facts: [
      ...facts,
      {
        ...fact('supported_function', kind, 'text', {
          basis: 'descriptive',
          direction: 'none',
          electrical_domain: 'none',
        }),
        id: 'fixture.' + kind + '.supported_function',
      },
    ],
    holds: [],
  };
  return prepareFunctionalProduct({
    id: draft.product.id,
    manufacturer: draft.product.manufacturer,
    model: kind,
    category: 'test',
    verification_status: 'unverified',
    source_refs: [{ id: 'fixture', url: draft.sources[0]!.url }],
    engineering_profile: {
      schema_version: 'engineering-profile.v1',
      component_id: draft.product.id,
      model: kind,
      manufacturer_revision: null,
      evidence: [],
      source_specification: draft,
    },
  });
}

// Pure project-authored controls, not manufacturer records or approval events.
type Mutable<T> = T extends readonly (infer V)[]
  ? Mutable<V>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;
const product = () => {
  const r = record('converter', [
    fact('input_voltage_range', { min: 16, max: 32 }, 'V'),
    fact('output_voltage_range', { min: 10, max: 14 }, 'V', { direction: 'output' }),
    fact('output_power', 120, 'W', { basis: 'continuous', direction: 'output' }),
    fact('input_current_max', 10, 'A'),
    fact('efficiency', 90, '%', { basis: 'continuous' }),
  ]);
  r.ports!.find((p) => p.direction === 'output')!.power_w = 120;
  r.ports!.find((p) => p.direction === 'input')!.current_a = 10;
  r.efficiency_fraction = 0.9;
  return r;
};
const declaration = (r: ComponentLibraryRecord): ProvisionalCatalogDeclaration => {
  const facts = r.engineering_profile!.source_specification!.facts;
  const ids = facts.map((f) => f.id);
  const paths = [
    ...r.ports!.map((p) => 'ports.' + p.id),
    ...r.capabilities!.map((c) => 'capabilities.' + c.id),
    ...r.power_paths!.map((p) => 'power_paths.' + p.id),
    'efficiency_fraction',
  ];
  return {
    version: 'provisional-engineering-catalog.v1',
    id: 'fixture.explicit-simulation',
    records: [r],
    fact_grants: [{ component_id: r.id, record_digest: passportDigest(r), fact_ids: ids }],
    path_grants: paths.map((path) => ({
      component_id: r.id,
      path,
      value_digest: passportDigest(engineeringPathValue(r, path)),
      fact_ids: ids,
    })),
    predicate_grants: [],
    installation_assumptions: [
      {
        id: 'load',
        statement:
          'Hypothetical instantaneous DC demand; nominal connectivity, no installation certification',
      },
    ],
  };
};
const run = (
  r = product(),
  power: number | number[] = 60,
  authorized = true,
  inputVoltage = 24,
  outputVoltage = 12,
) => {
  const powers = Array.isArray(power) ? power : [power];
  const d = declaration(r),
    ctx = authorized ? createProvisionalEngineeringContext(d) : undefined;
  const generation = generateArchitectures({
    schema_version: '2.0.0',
    assumptions: [
      {
        id: 'lab',
        origin: 'project',
        statement: 'Hypothetical regulated laboratory source; instantaneous test only',
      },
    ],
    requirements: {
      id: 'fixture.sandbox',
      storage: { required: false },
      operating_point: {
        version: 'engineering-operating-point.v1',
        coincident_load_ids: powers.map((_, i) => 'load' + i),
        external_supplies: [
          {
            domain_id: 'house',
            voltage_v: inputVoltage,
            current_limit_a: 10,
            power_limit_w: 240,
            assumption_id: 'lab',
          },
        ],
      },
      fixed_house_voltage_v: inputVoltage,
      loads: powers.map((watts, i) => ({
        id: 'load' + i,
        domain: { kind: 'dc' as const, nominal_voltage_v: outputVoltage },
        required_power_w: watts,
      })),
      charging_sources: [],
    },
  });
  const candidate = generation.candidates[0]!,
    role = candidate.required_roles[0]!;
  const selection = evaluateProductSelection(
    {
      schema_version: '1.0.0',
      generation,
      candidate_id: candidate.id,
      corpus: [r],
      fixed_existing: [{ role_id: role.id, component_id: r.id }],
      assemblies: [],
    },
    undefined,
    ctx,
  );
  const binding = selection.roles[0]!.candidates[0]!.bindings.find(
    (b) =>
      b.witness.interfaces.dc === 'function.input' &&
      b.witness.interfaces.output === 'function.output',
  )!;
  const handoff = bindProductSelection(
    selection,
    [{ role_id: role.id, component_id: r.id, binding_id: binding.id }],
    { evaluation_context: ctx },
  );
  const passport = evaluateInstalledSystem(handoff.input, handoff.catalog, ctx);
  return { ctx, d, selection, handoff, passport, binding };
};

function expectConversionWithProtectionHolds(evaluation: ReturnType<typeof run>) {
  expect(evaluation.binding.status).toBe('ELIGIBLE');
  expect(evaluation.passport.result.status).toBe('unresolved');
  expect(
    evaluation.passport.decisions.filter((decision) => decision.status !== 'satisfied'),
  ).toEqual([
    expect.objectContaining({ code: 'source_derived_protection', status: 'unresolved' }),
    expect.objectContaining({ code: 'source_derived_protection', status: 'unresolved' }),
  ]);
}

describe('isolated provisional engineering authority', () => {
  it('uses the production Phase4/5/binding/3 chain with two-dimensional positive, negative and missing outcomes', () => {
    for (const [power, status] of [
      [60, 'unresolved'],
      [180, 'blocked'],
    ] as const) {
      const r = run(product(), power);
      expect(r.passport.result.status).toBe(status);
      if (status === 'unresolved') expectConversionWithProtectionHolds(r);
      expect(r.passport.evaluation_provenance).toMatchObject({
        evaluation_scope: 'sandbox',
        evidence_authority: 'simulation_only',
      });
      expect(r.passport.component_bindings[0]!.record.verification_status).toBe('unverified');
      expect(
        parseEngineeringPassport(serializeEngineeringPassport(r.passport, r.ctx), r.ctx),
      ).toEqual(r.passport);
      expect(parseProductSelection(serializeProductSelection(r.selection, r.ctx), r.ctx)).toEqual(
        r.selection,
      );
    }
    const missing = product();
    delete missing.ports!.find((p) => p.direction === 'input')!.current_a;
    expect(run(missing).passport.result.status).toBe('unresolved');
  });
  it('ordinary evaluation cannot inherit simulation eligibility or consume marked artifacts', () => {
    const r = run();
    expect(run(product(), 60, false).passport.result.status).toBe('unresolved');
    expect(() => evaluateInstalledSystem(r.handoff.input, r.handoff.catalog)).toThrow('Sandbox');
    expect(() => evaluateProductSelection(r.selection.input)).toThrow('Sandbox');
    expect(() => serializeEngineeringPassport(r.passport)).toThrow('Sandbox');
    expect(() => parseEngineeringPassport(JSON.stringify(r.passport))).toThrow('Sandbox');
    expect(() => serializeProductSelection(r.selection)).toThrow('Sandbox');
    const input = structuredClone(r.handoff.input);
    delete (input as { evaluation_provenance?: unknown }).evaluation_provenance;
    expect(evaluateInstalledSystem(input, r.handoff.catalog).result.status).toBe('unresolved');
  });
  it('loses authority on JSON/cache/context copying and refuses mixed catalogs', () => {
    const r = run();
    expect(() =>
      evaluateInstalledSystem(r.handoff.input, r.handoff.catalog, structuredClone(r.ctx)),
    ).toThrow('process-local');
    const other = product();
    other.model = 'different model';
    expect(() => evaluateInstalledSystem(r.handoff.input, [other], r.ctx)).toThrow('immutable');
    expect(() =>
      evaluateInstalledSystem(
        r.handoff.input,
        r.handoff.catalog,
        createProvisionalEngineeringContext({ ...r.d, id: 'other-scope' }),
      ),
    ).toThrow('process-local');
  });
  it.each([
    'record-digest',
    'source-hash',
    'model',
    'fact-owner',
    'path-value',
    'ambiguity',
    'verified-label',
    'event',
  ])('rejects invalid scope: %s', (change) => {
    const d = structuredClone(declaration(product())) as Mutable<ProvisionalCatalogDeclaration>;
    const r = d.records[0]!;
    if (change === 'record-digest') d.fact_grants[0]!.record_digest = 'sha256:' + 'b'.repeat(64);
    if (change === 'source-hash')
      r.engineering_profile!.source_specification!.sources[0]!.content_digest =
        'sha256:' + 'b'.repeat(64);
    if (change === 'model')
      r.engineering_profile!.source_specification!.sources[0]!.model = 'sibling';
    if (change === 'fact-owner') d.fact_grants[0]!.fact_ids = ['other-model.fact'];
    if (change === 'path-value') d.path_grants[0]!.value_digest = 'sha256:' + 'b'.repeat(64);
    if (change === 'ambiguity')
      r.engineering_profile!.source_specification!.facts[0]!.disposition = 'evidence_ambiguity';
    if (change === 'verified-label') r.verification_status = 'verified';
    if (change === 'event') (r as Record<string, unknown>).engineering_verification_history = [];
    expect(() => createProvisionalEngineeringContext(d)).toThrow();
  });
  it.each([
    '../private/jobs',
    'C:/external/catalog.json',
    'file:///C:/secret',
    'protected-directory',
  ])('accepts no file paths or writable service references: %s', (path) => {
    expect(() =>
      createProvisionalEngineeringContext({
        ...declaration(product()),
        path,
      } as ProvisionalCatalogDeclaration),
    ).toThrow('Closed');
  });
  it('freezes all catalog/grant snapshots and produces deterministic scoped outputs', () => {
    const r = run();
    expect(Object.isFrozen(r.ctx!.declaration.records[0]!.ports)).toBe(true);
    expect(() => {
      (r.ctx!.declaration.records[0]!.ports as unknown[]).push({});
    }).toThrow();
    expect(run().passport).toEqual(r.passport);
    expect(r.d.records[0]!.verification_status).toBe('unverified');
    expect(r.d.records[0]).not.toHaveProperty('engineering_verification_history');
  });
});

describe('read-only sandbox catalog filesystem boundary', () => {
  it('reads only named plain owned JSON, refusing traversal, external paths and alias files', () => {
    const root = mkdtempSync(join(tmpdir(), 'expedition-sandbox-'));
    const cleanup = () => {
      if (!resolve(root).startsWith(resolve(tmpdir()) + sep + 'expedition-sandbox-'))
        throw new Error('Unsafe fixture cleanup target');
      rmSync(root, { recursive: true, force: true });
    };
    try {
      const isolated = join(root, 'isolated');
      mkdirSync(isolated);
      writeFileSync(join(isolated, 'record.json'), JSON.stringify(declaration(product())));
      const reader = createProvisionalCatalogReader(isolated, ['record.json']);
      expect(reader('record.json').provenance.evidence_authority).toBe('simulation_only');
      for (const name of ['../record.json', join(root, 'outside.json'), 'unlisted.json'])
        expect(() => reader(name)).toThrow('allowlist');
      expect(() => createProvisionalCatalogReader(isolated, ['../record.json'])).toThrow();
      linkSync(join(isolated, 'record.json'), join(isolated, 'hardlink.json'));
      expect(() => reader('record.json')).toThrow('links');
      expect(() =>
        createProvisionalCatalogReader(isolated, ['hardlink.json'])('hardlink.json'),
      ).toThrow('links');
      const alias = join(root, 'alias');
      symlinkSync(isolated, alias, process.platform === 'win32' ? 'junction' : 'dir');
      expect(() => createProvisionalCatalogReader(alias, ['record.json'])).toThrow('links');
      for (const path of [join(root, 'data', 'components'), join(root, '.git'), join(root, 'jobs')])
        expect(() => createProvisionalCatalogReader(path, ['record.json'])).toThrow(
          'outside sandbox',
        );
    } finally {
      cleanup();
    }
  });
});

describe('generic operating-point consumers', () => {
  it('retains one authoritative system-voltage-class meaning and distinct native energy arithmetic', () => {
    expect(sourcePropertyContract('system_voltage_class', 'V')?.id).toBe(
      'battery.nominal_domain_class_v',
    );
    expect(
      deriveNativeBatteryUnit({ nominalVoltageV: 25.6, nominalCapacityAh: 100 }),
    ).toMatchObject({
      ok: true,
      value: { nominalVoltageV: 25.6, nominalEnergyWh: 2560, totalUnitCount: 1 },
    });
  });
  it('does not export functional simulation labels as portable official authority', () => {
    const r = product();
    const context = {
      version: 'functional-engineering.v2' as const,
      uses: [
        {
          id: 'u',
          instance_id: 'i',
          function_id: 'function.dc_converter',
          mode: 'conversion',
          input_voltage_v: 24,
          conditions: [],
        },
      ],
    };
    const instances = [{ id: 'i', component_id: r.id }],
      diagnostic = evaluateFunctionalEngineering(context, instances, [r]);
    const d = {
      ...declaration(r),
      predicate_grants: diagnostic.checks.map((c) => ({ id: c.id, fact_ids: c.fact_ids })),
    };
    const authority = createProvisionalEngineeringContext(d),
      result = evaluateFunctionalEngineering(context, instances, [r], authority);
    const check = result.checks.find((c) => c.id === 'u.input_voltage')!;
    expect(scopedFunctionalCheckStatus(check, result.version, authority)).toBe('satisfied');
    expect(functionalCheckStatus(check, result.version)).toBe('unresolved');
    expect(scopedFunctionalCheckStatus(check, result.version)).toBe('unresolved');
  });
  it('creates a separate intermediate DC role for an explicitly supplied AC feed voltage', () => {
    const generation = generateArchitectures({
      schema_version: '2.0.0',
      assumptions: [
        { id: 'feed', origin: 'project', statement: 'Explicit hypothetical 12V inverter feed' },
      ],
      requirements: {
        id: 'intermediate',
        fixed_house_voltage_v: 24,
        storage: { required: true, minimum_nominal_energy_wh: 100 },
        loads: [
          {
            id: 'ac',
            domain: { kind: 'ac', nominal_voltage_v: 120, frequency_hz: 60 },
            required_power_w: 40,
            dc_supply: { voltage_v: 12, input_budget_w: 60, assumption_id: 'feed' },
          },
        ],
        charging_sources: [],
      },
    });
    const c = generation.candidates[0]!;
    expect(c.required_roles.filter((r) => r.function === 'dc_conversion')).toHaveLength(1);
    expect(c.required_roles.filter((r) => r.function === 'inverter')).toHaveLength(1);
    expect(c.topology.domains.some((d) => d.kind === 'dc' && d.nominal_voltage_v === 12)).toBe(
      true,
    );
  });
});

describe('source-owned circuit protective rating consumer', () => {
  const r = product() as Mutable<ComponentLibraryRecord>;
  r.id = 'fixture.protective';
  r.protection = {
    instances: [
      {
        id: 'ocpd',
        function: 'overcurrent',
        application: 'external_circuit',
        target: { kind: 'conductive_relationship', id: 'branch' },
      },
    ],
  };
  r.conductive_relationships = [
    {
      id: 'branch',
      participants: [
        { kind: 'port', id: 'function.input' },
        { kind: 'port', id: 'function.output' },
      ],
      constraints: [
        { kind: 'continuous_rating', quantity: 'current', unit: 'A', domain: 'dc', value: 10 },
      ],
      interruption_capabilities: [
        {
          id: 'fault',
          kind: 'fault_current_interrupting',
          domain: 'dc',
          current: 1000,
          voltage: 60,
        },
      ],
    },
  ];
  const w: CircuitRatingWitness = {
    version: 'circuit-rating-witness.v1',
    protective_instance_id: 'fuse',
    relationship_id: 'branch',
    protection_id: 'ocpd',
    domain: 'dc',
    prospective_fault_a: 500,
    conductor_ampacity_a: 15,
    conductor_voltage_rating_v: 60,
    loop_resistance_ohm: 0.02,
    maximum_drop_v: 1,
    assumption_id: 'installation',
    rationale:
      'Synthetic complete electrical budget; no external source or installation certification',
  };
  const run = (witness: CircuitRatingWitness | undefined = w, record: ComponentLibraryRecord = r) =>
    evaluateCircuitRatingWitness(witness, 24, 5, [{ id: 'fuse', component_id: r.id }], [record]);
  it('checks exact OCPD witness, conductor ampacity, interrupting voltage/current and explicit loop drop', () => {
    expect(run().supported).toBe(true);
    expect(run({ ...w, prospective_fault_a: 1001 }).supported).toBe(false);
    expect(run({ ...w, conductor_ampacity_a: 9 }).supported).toBe(false);
    expect(run({ ...w, loop_resistance_ohm: 1 }).supported).toBe(false);
    expect(run({ ...w, domain: 'ac' }).supported).toBeUndefined();
    expect(run({ ...w, protection_id: 'not-a-function' }).supported).toBeUndefined();
  });
  it('executes fitted branch witnesses and rejects missing/overbudget branches in the normal functional consumer', () => {
    const panel = record('distribution', []),
      instances = [
        { id: 'panel', component_id: panel.id },
        { id: 'fuse', component_id: r.id },
      ];
    const use = {
      id: 'panel-use',
      instance_id: 'panel',
      function_id: 'function.distribution',
      mode: 'distribution',
      input_voltage_v: 24,
      current_a: 5,
      branch_count: 2,
      circuit_protection: w,
      conditions: [],
    };
    const branches = [
      { id: 'lighting', voltage_v: 24, current_a: 2, protection: w },
      { id: 'pump', voltage_v: 24, current_a: 3, protection: w },
    ];
    const evaluate = (bs: typeof branches) =>
      evaluateFunctionalEngineering(
        { version: 'functional-engineering.v2', uses: [{ ...use, branch_circuits: bs }] },
        instances,
        [panel, r],
      ).checks;
    expect(evaluate(branches).find((c) => c.id === 'panel-use.branch_protection')?.truth).toBe(
      'YES',
    );
    expect(
      evaluate(branches.slice(0, 1)).find((c) => c.id === 'panel-use.branch_protection')?.truth,
    ).toBe('UNKNOWN');
    expect(
      evaluate([{ ...branches[0]!, current_a: 3 }, branches[1]!]).find(
        (c) => c.id === 'panel-use.branch_budget',
      )?.truth,
    ).toBe('NO');
  });
  it('checks exact source terminal groups and installed protective coordination instead of an unconditional connection placeholder', () => {
    const unit = product(),
      draft = unit.engineering_profile!.source_specification!;
    draft.ports = [
      {
        id: 'IN',
        label: 'Synthetic input group',
        domain: 'dc',
        direction: 'input',
        voltage_v: { min: 16, max: 32 },
        source_fact_ids: [draft.facts[0]!.id],
      },
      {
        id: 'OUT',
        label: 'Synthetic output group',
        domain: 'dc',
        direction: 'output',
        voltage_v: { min: 10, max: 14 },
        source_fact_ids: [draft.facts[1]!.id],
      },
    ];
    const converter = prepareFunctionalProduct(unit),
      instances = [
        { id: 'a', component_id: converter.id },
        { id: 'b', component_id: converter.id },
        { id: 'fuse', component_id: r.id },
      ];
    const uses = [
      {
        id: 'a',
        instance_id: 'a',
        function_id: 'function.dc_converter',
        mode: 'conversion',
        input_voltage_v: 24,
        output_voltage_v: 12,
        conditions: [],
      },
      {
        id: 'b',
        instance_id: 'b',
        function_id: 'function.dc_converter',
        mode: 'conversion',
        input_voltage_v: 12,
        output_voltage_v: 12,
        conditions: [],
      },
    ];
    const installation = {
      version: 'functional-connection-installation.v1' as const,
      from_terminal_group_id: 'OUT',
      to_terminal_group_id: 'IN',
      voltage_v: 12,
      current_a: 5,
      protection: w,
    };
    const evaluate = (installed: typeof installation | undefined) =>
      evaluateFunctionalEngineering(
        {
          version: 'functional-engineering.v2',
          uses,
          connections: [
            {
              id: 'wire',
              kind: 'power',
              from_use_id: 'a',
              to_use_id: 'b',
              from_port_id: 'source.out',
              to_port_id: 'source.in',
              ...(installed ? { installation: installed } : {}),
            },
          ],
        },
        instances,
        [converter, r],
      ).checks.find((c) => c.id === 'wire.installation')?.truth;
    expect(evaluate(installation)).toBe('YES');
    expect(evaluate(undefined)).toBe('UNKNOWN');
    expect(evaluate({ ...installation, voltage_v: 24 })).toBe('NO');
    expect(evaluate({ ...installation, from_terminal_group_id: 'wrong' })).toBe('UNKNOWN');
  });
  it('cannot turn an ordinary carry-current contact or absent installed witness into fault protection', () => {
    const contact = structuredClone(r);
    delete contact.conductive_relationships![0]!.interruption_capabilities;
    expect(run(w, contact).supported).toBeUndefined();
    expect(evaluateCircuitRatingWitness(undefined, 24, 5, [], []).supported).toBeUndefined();
  });
});

describe('source-bound altitude thermal relationship', () => {
  const ref: SourceGroundedFact['conditions'] = [
    { key: 'ambient_temperature_c', unit: 'degC', value: { min: -40, max: 50 } },
    { key: 'altitude_m', unit: 'm', value: { min: 0, max: 2000 } },
  ];
  const base = record('converter', [
    fact('input_voltage_range', { min: 16, max: 32 }, 'V'),
    fact('output_voltage_range', { min: 10, max: 14 }, 'V', { direction: 'output' }),
    fact('output_power', 120, 'W', { basis: 'continuous', direction: 'output', conditions: ref }),
    fact('altitude_derating_start', 2000, 'm', { direction: 'none', electrical_domain: 'none' }),
    fact('altitude_derating_ceiling', 5000, 'm', { direction: 'none', electrical_domain: 'none' }),
    fact('ambient_altitude_reduction', 3.5, 'degC/km', {
      direction: 'none',
      electrical_domain: 'none',
    }),
  ]);
  const facts = base.engineering_profile!.source_specification!.facts;
  const id = (q: string) => facts.find((f) => f.quantity === q)!.id;
  const contract = {
    version: 'altitude-thermal.v1' as const,
    source_id: 'fixture',
    context_digest: digest,
    model: 'converter',
    rating_fact_ids: [id('output_power')],
    onset_fact_id: id('altitude_derating_start'),
    ceiling_fact_id: id('altitude_derating_ceiling'),
    rate_fact_id: id('ambient_altitude_reduction'),
    reference_conditions: ref,
  };
  const r = prepareFunctionalProduct(base, {
    version: 'functional-product-preparation.v2',
    peak_duties: [],
    altitude_duties: [contract],
  });
  it.each([
    [2000, 50, 'YES'],
    [5000, 35, 'YES'],
    [5000, 45, 'UNKNOWN'],
    [5001, 35, 'NO'],
    [0, -41, 'UNKNOWN'],
    [undefined, 25, 'UNKNOWN'],
  ] as const)(
    'applies onset, ceiling and thermal scope: %s m / %s C',
    (altitude, temperature, truth) => {
      const result = evaluateFunctionalEngineering(
        {
          version: 'functional-engineering.v2',
          uses: [
            {
              id: 'u',
              instance_id: 'i',
              function_id: 'function.dc_converter',
              mode: 'conversion',
              input_voltage_v: 24,
              output_voltage_v: 12,
              output_power_w: 60,
              current_a: 5,
              temperature_point: 'ambient',
              temperature_c: temperature,
              ...(altitude === undefined ? {} : { altitude_m: altitude }),
              conditions: [],
            },
          ],
        },
        [{ id: 'i', component_id: r.id }],
        [r],
      );
      const relevant = result.checks.filter((c) =>
        ['u.altitude_scope', 'u.altitude_thermal'].includes(c.id),
      );
      expect(relevant.some((c) => c.truth === truth)).toBe(true);
      if (truth === 'YES') expect(relevant.every((c) => c.truth === 'YES')).toBe(true);
    },
  );
  it('rejects a changed source/model/reference snapshot rather than widening a rating', () => {
    expect(() =>
      prepareFunctionalProduct(base, {
        version: 'functional-product-preparation.v2',
        peak_duties: [],
        altitude_duties: [{ ...contract, model: 'sibling' }],
      }),
    ).toThrow();
    expect(() =>
      prepareFunctionalProduct(base, {
        version: 'functional-product-preparation.v2',
        peak_duties: [],
        altitude_duties: [{ ...contract, reference_conditions: [] }],
      }),
    ).toThrow();
  });
});

it('refuses a forged official cache entry even after markers are removed and hashes recomputed', () => {
  const value = JSON.parse(JSON.stringify(run().passport));
  const strip = (v: unknown): void => {
    if (!v || typeof v !== 'object') return;
    delete (v as Record<string, unknown>).evaluation_provenance;
    for (const child of Object.values(v)) strip(child);
  };
  strip(value);
  value.input_digest = passportDigest(value.input);
  const { passport_digest: oldDigest, ...body } = value;
  expect(oldDigest).toBeTruthy();
  value.passport_digest = passportDigest(body);
  expect(() => parseEngineeringPassport(JSON.stringify(value))).toThrow();
});

it('aggregates simultaneous branches on one actual converter through all four production phases', () => {
  const good = run(product(), [30, 40]);
  expect(good.selection.roles).toHaveLength(1);
  expectConversionWithProtectionHolds(good);
  expect(good.passport.decisions.find((d) => d.id.startsWith('shared:'))?.status).toBe('satisfied');
  const bad = run(product(), [70, 70]);
  expect(bad.passport.result.status).toBe('blocked');
  expect(bad.passport.decisions.find((d) => d.id.startsWith('shared:'))?.status).toBe('blocked');
});
it('uses a separately identified synthetic 12-to-24 control without claiming a real cohort product supports it', () => {
  const r = record('converter', [
    fact('input_voltage_range', { min: 8, max: 16 }, 'V'),
    fact('output_voltage_range', { min: 20, max: 28 }, 'V', { direction: 'output' }),
    fact('output_power', 120, 'W', { basis: 'continuous', direction: 'output' }),
    fact('input_current_max', 10, 'A'),
    fact('efficiency', 90, '%', { basis: 'continuous' }),
  ]);
  r.ports!.find((p) => p.direction === 'output')!.power_w = 120;
  r.ports!.find((p) => p.direction === 'input')!.current_a = 10;
  r.efficiency_fraction = 0.9;
  expectConversionWithProtectionHolds(run(r, 60, true, 12, 24));
});

it('ordinary production evaluation cannot promote a source draft by changing only its verified label', () => {
  const r = product();
  r.verification_status = 'verified';
  expect(() => run(r, 60, false)).toThrow('verification is stale');
  const ordinary = run(product(), 60, false);
  const passport = evaluateInstalledSystem(ordinary.handoff.input, [r]);
  const evaluated = { passport };
  expect(evaluated.passport.result.status).toBe('unresolved');
  expect(
    evaluated.passport.examined_evidence.every((e) => e.engineering_use.state === 'withheld'),
  ).toBe(true);
  expect(parseEngineeringPassport(serializeEngineeringPassport(evaluated.passport))).toEqual(
    evaluated.passport,
  );
});

it('calculates mode-specific AC input current with explicit input PF and loaded losses, including a concurrent-input lower-bound negative', () => {
  const r = record('multifunction', []),
    instances = [{ id: 'ac', component_id: r.id }];
  const use = {
    id: 'ac-use',
    instance_id: 'ac',
    function_id: 'function.inverter_charger',
    mode: 'charging',
    input_voltage_v: 120,
    output_voltage_v: 14.4,
    output_power_w: 100,
    current_a: 100 / 14.4,
    input_power_factor: 0.5,
    power_factor: 0.9,
    efficiency_assumption: {
      fraction: 0.8,
      rationale: 'Synthetic explicit loaded point including internal consumption',
    },
    bypass_load_a: 0,
    charger_input_a: 1,
    source_limit_a: 2,
    conditions: [],
  };
  const evaluate = (input: typeof use) =>
    evaluateFunctionalEngineering(
      {
        version: 'functional-engineering.v2',
        operating_point: 'electrical-operating-point.v1',
        uses: [input],
      },
      instances,
      [r],
    );
  const negative = evaluate(use);
  expect(negative.calculations.find((c) => c.id === 'ac-use.shared_ac_current')?.value).toBeCloseTo(
    100 / 0.8 / 120 / 0.5,
    12,
  );
  expect(negative.checks.find((c) => c.id === 'ac-use.source_current')?.truth).toBe('NO');
  expect(
    evaluate({ ...use, source_limit_a: 3 }).checks.find((c) => c.id === 'ac-use.source_current')
      ?.truth,
  ).toBe('YES');
  const missing = { ...use } as Partial<typeof use>;
  delete missing.input_power_factor;
  expect(
    evaluate(missing as typeof use).checks.find((c) => c.id === 'ac-use.source_current')?.truth,
  ).toBe('UNKNOWN');
  const bypass = {
    ...use,
    mode: 'bypass',
    output_voltage_v: 120,
    output_power_w: 60,
    bypass_load_a: 0.625,
    charger_input_a: 1,
  };
  const transfer = evaluate(bypass);
  expect(transfer.calculations.find((c) => c.id === 'ac-use.shared_ac_current')?.value).toBe(2.25);
  expect(transfer.checks.find((c) => c.id === 'ac-use.source_current')?.truth).toBe('NO');
});

describe('source-stated continuous thermal curves', () => {
  const refs: SourceGroundedFact['conditions'] = [
    { key: 'ambient_temperature_c', unit: 'degC', value: { min: 0, max: 20 } },
    { key: 'altitude_m', unit: 'm', value: { min: 0, max: 1000 } },
  ];
  const make = () =>
    record('converter', [
      fact('input_voltage_range', { min: 16, max: 32 }, 'V'),
      fact('output_voltage_range', { min: 10, max: 14 }, 'V', { direction: 'output' }),
      fact('output_power', 100, 'W', {
        basis: 'continuous',
        direction: 'output',
        conditions: refs,
      }),
      ...[
        [20, 1],
        [60, 0.5],
      ].map(([t, f]) =>
        fact('continuous_power_fraction', f!, 'fraction', {
          basis: 'continuous',
          direction: 'output',
          conditions: [
            { key: 'altitude_m', unit: 'm', value: { min: 0, max: 1000 } },
            { key: 'ambient_temperature_c', unit: 'degC', value: t! },
          ],
        }),
      ),
      fact('rating_curve_interpolation', 'linear', 'text', {
        basis: 'descriptive',
        direction: 'none',
        electrical_domain: 'none',
      }),
      fact('ambient_temperature_range', { min: 0, max: 80 }, 'degC', {
        direction: 'none',
        electrical_domain: 'none',
        conditions: [{ key: 'measurement_point', unit: 'text', value: 'ambient' }],
      }),
      fact('altitude_derating_start', 1000, 'm', { direction: 'none', electrical_domain: 'none' }),
      fact('altitude_derating_ceiling', 3000, 'm', {
        direction: 'none',
        electrical_domain: 'none',
      }),
      fact('ambient_altitude_reduction', 2, 'degC/km', {
        direction: 'none',
        electrical_domain: 'none',
      }),
    ]);
  const base = make(),
    fs = base.engineering_profile!.source_specification!.facts,
    id = (q: string) => fs.find((f) => f.quantity === q)!.id;
  const curve = {
    version: 'continuous-power-thermal-curve.v1' as const,
    function_kind: 'dc_converter' as const,
    source_id: 'fixture',
    context_digest: digest,
    model: 'converter',
    base_rating_fact_id: id('output_power'),
    fraction_fact_ids: fs
      .filter((f) => f.quantity === 'continuous_power_fraction')
      .map((f) => f.id),
    interpolation_fact_id: id('rating_curve_interpolation'),
    altitude_correction: 'source_ambient_shift' as const,
  };
  const altitude = {
    version: 'altitude-thermal.v1' as const,
    source_id: 'fixture',
    context_digest: digest,
    model: 'converter',
    rating_fact_ids: [id('output_power')],
    onset_fact_id: id('altitude_derating_start'),
    ceiling_fact_id: id('altitude_derating_ceiling'),
    rate_fact_id: id('ambient_altitude_reduction'),
    reference_conditions: refs,
  };
  const prepared = () =>
    prepareFunctionalProduct(base, {
      version: 'functional-product-preparation.v2',
      peak_duties: [],
      altitude_duties: [altitude],
      thermal_curves: [curve],
    });
  const evaluate = (temperature: number, watts: number, altitudeM = 1000) =>
    evaluateFunctionalEngineering(
      {
        version: 'functional-engineering.v2',
        operating_point: 'electrical-operating-point.v1',
        uses: [
          {
            id: 'u',
            instance_id: 'i',
            function_id: 'function.dc_converter',
            mode: 'conversion',
            input_voltage_v: 24,
            output_voltage_v: 12,
            output_power_w: watts,
            current_a: watts / 12,
            temperature_c: temperature,
            temperature_point: 'ambient',
            altitude_m: altitudeM,
            direction: 'forward',
            efficiency_assumption: { fraction: 0.8, rationale: 'Synthetic loaded point' },
            conditions: [],
          },
        ],
      },
      [{ id: 'i', component_id: base.id }],
      [prepared()],
    );
  it.each([
    [20, 100, 'YES'],
    [40, 75, 'YES'],
    [40, 76, 'NO'],
    [60, 50, 'YES'],
    [60, 51, 'NO'],
    [65, 40, 'UNKNOWN'],
  ])(
    'distinguishes full rating, interpolation, overload and absent extrapolation: %s C / %s W',
    (temperature, watts, truth) => {
      const r = evaluate(temperature as number, watts as number);
      expect(r.checks.find((c) => c.id === 'u.real_power')?.truth).toBe(truth);
      if (temperature === 65)
        expect(r.checks.find((c) => c.id === 'u.altitude_thermal')?.truth).toBe('UNKNOWN');
    },
  );
  it('applies the source-owned altitude shift before the same interpolation and retains exact derivation inputs', () => {
    const r = evaluate(40, 70, 3000),
      c = r.calculations.find((c) => c.id === 'u.continuous_thermal_power')!;
    expect(c.value).toBe(70);
    expect(c.inputs).toMatchObject({
      coordinate_c: 44,
      base_power_w: 100,
      left_c: 20,
      right_c: 60,
    });
    expect(r.checks.find((c) => c.id === 'u.current')?.truth).toBe('YES');
  });
  it('refuses stale/wrong-model/unsupported interpolation and unordered anchor conditions', () => {
    for (const change of [
      { model: 'sibling' },
      { context_digest: 'sha256:' + 'b'.repeat(64) },
      { fraction_fact_ids: [...curve.fraction_fact_ids].reverse() },
    ])
      expect(() =>
        prepareFunctionalProduct(base, {
          version: 'functional-product-preparation.v2',
          peak_duties: [],
          altitude_duties: [altitude],
          thermal_curves: [{ ...curve, ...change }],
        }),
      ).toThrow();
    const changed = structuredClone(base);
    changed.engineering_profile!.source_specification!.facts.find(
      (f) => f.quantity === 'rating_curve_interpolation',
    )!.normalized.value = 'spline';
    expect(() =>
      prepareFunctionalProduct(changed, {
        version: 'functional-product-preparation.v2',
        peak_duties: [],
        altitude_duties: [altitude],
        thermal_curves: [curve],
      }),
    ).toThrow();
  });
});
describe('instantaneous point input consistency', () => {
  const settings = {
    chemistry: 'fixture',
    max_voltage_v: 28,
    max_current_a: 4,
    equalization: false,
    temperature_compensation: false,
  };
  it.each([
    [3, 'YES'],
    [5, 'NO'],
    [undefined, 'UNKNOWN'],
  ])('checks programmed charger current independently from nameplate: %s A', (amps, truth) => {
    const r = record('dccharger', [
      fact('charge_current', 20, 'A', { direction: 'output', basis: 'continuous' }),
    ]);
    const result = evaluateFunctionalEngineering(
      {
        version: 'functional-engineering.v2',
        operating_point: 'electrical-operating-point.v1',
        uses: [
          {
            id: 'u',
            instance_id: 'i',
            function_id: 'function.charge_controller',
            mode: 'charging',
            output_voltage_v: 25.6,
            current_a: amps as number | undefined,
            charger_settings: settings,
            conditions: [],
          },
        ],
      },
      [{ id: 'i', component_id: r.id }],
      [r],
    );
    expect(result.checks.find((c) => c.id === 'u.programmed_current')?.truth).toBe(truth);
  });
  it.each([
    [25.6, 'YES'],
    [28.8, 'NO'],
    [undefined, 'UNKNOWN'],
  ])('requires one instantaneous battery terminal voltage: %s V', (volts, truth) => {
    const r = record('battery', [fact('operating_voltage_range', { min: 20, max: 30 }, 'V')]);
    const result = evaluateFunctionalEngineering(
      {
        version: 'functional-engineering.v2',
        operating_point: 'electrical-operating-point.v1',
        uses: [
          {
            id: 'u',
            instance_id: 'i',
            function_id: 'function.battery',
            mode: 'discharge',
            input_voltage_v: volts as number | undefined,
            output_voltage_v: 25.6,
            conditions: [],
          },
        ],
      },
      [{ id: 'i', component_id: r.id }],
      [r],
    );
    expect(result.checks.find((c) => c.id === 'u.terminal_point')?.truth).toBe(truth);
  });
  it.each([
    [2, 'positive_forward', 'YES'],
    [-2, 'positive_forward', 'NO'],
    [2, undefined, 'UNKNOWN'],
  ])('binds measured current and explicit sense polarity: %s / %s', (amps, polarity, truth) => {
    const b = record('battery', [fact('discharge_current', 10, 'A')]),
      m = record('monitor', [fact('reference_shunt_current', 500, 'A')]);
    const bp = b.engineering_profile!.functional_model!.functions[0]!.interfaces[0]!,
      mp = m.engineering_profile!.functional_model!.functions[0]!.interfaces.find(
        (i) => i.role === 'sense',
      )!;
    const result = evaluateFunctionalEngineering(
      {
        version: 'functional-engineering.v2',
        operating_point: 'electrical-operating-point.v1',
        uses: [
          {
            id: 'b',
            instance_id: 'b',
            function_id: 'function.battery',
            current_a: 2,
            direction: 'forward',
            conditions: [],
          },
          {
            id: 'm',
            instance_id: 'm',
            function_id: 'function.monitor',
            measured_current_a: amps as number,
            conditions: [],
          },
        ],
        connections: [
          {
            id: 'sense',
            kind: 'measurement',
            from_use_id: 'b',
            to_use_id: 'm',
            from_port_id: bp.port_id,
            to_port_id: mp.port_id,
            measurement_polarity: polarity as 'positive_forward' | undefined,
          },
        ],
      },
      [
        { id: 'b', component_id: b.id },
        { id: 'm', component_id: m.id },
      ],
      [b, m],
    );
    expect(result.checks.find((c) => c.id === 'sense.measured_path_current')?.truth).toBe(truth);
  });
});
describe('regulated charger delivered-power consumer', () => {
  it.each([
    [25.6, 500, 'YES'],
    [25.6, 520, 'NO'],
    [undefined, 100, 'UNKNOWN'],
  ])(
    'derives a conditional output budget from source charge current at %s V / %s W',
    (volts, watts, truth) => {
      const r = record('dccharger', [
        fact('charge_current', 20, 'A', { direction: 'output', basis: 'continuous' }),
      ]);
      const result = evaluateFunctionalEngineering(
        {
          version: 'functional-engineering.v2',
          uses: [
            {
              id: 'u',
              instance_id: 'i',
              function_id: 'function.charge_controller',
              mode: 'charging',
              output_voltage_v: volts as number | undefined,
              output_power_w: watts as number,
              conditions: [],
            },
          ],
        },
        [{ id: 'i', component_id: r.id }],
        [r],
      );
      expect(result.checks.find((c) => c.id === 'u.real_power')?.truth).toBe(truth);
    },
  );
});

describe('exact point dispatch across production binding', () => {
  it.each([
    [60, 'satisfied'],
    [61, 'blocked'],
  ])('compares functional dispatch %s W with all actual route demand', (watts, status) => {
    const r = run();
    const instance = r.handoff.input.architecture.installation.component_instances![0]!;
    r.handoff.input.requirements.functional_engineering = {
      version: 'functional-engineering.v2',
      operating_point: 'electrical-operating-point.v1',
      uses: [
        {
          id: 'dispatch',
          instance_id: instance.id,
          function_id: 'function.dc_converter',
          mode: 'dc_conversion',
          input_voltage_v: 24,
          output_voltage_v: 12,
          output_power_w: watts as number,
          current_a: (watts as number) / 12,
          efficiency_assumption: { fraction: 0.9, rationale: 'Synthetic loaded point' },
          conditions: [],
        },
      ],
    };
    const p = evaluateInstalledSystem(r.handoff.input, r.handoff.catalog, r.ctx);
    expect(p.decisions.find((d) => d.id.startsWith('operating-dispatch:'))?.status).toBe(status);
  });
});

describe('immutable time-evaluation snapshot cache boundary', () => {
  it('memoizes only evaluation-owned deep copies and never a mutable or outer-frozen caller', () => {
    const raw = product(),
      ctx = createProvisionalEngineeringContext(declaration(raw));
    const owned = immutableEngineeringSnapshot(raw);
    assertEvaluationContext(ctx, [owned]);
    assertEvaluationContext(ctx, [owned]);
    expect(() => {
      owned.ports![0]!.power_w = 999;
    }).toThrow();
    const shallow = Object.freeze(product());
    assertEvaluationContext(ctx, [shallow]);
    shallow.ports![0]!.power_w = 999;
    expect(() => assertEvaluationContext(ctx, [shallow])).toThrow('escaped');
  });
  it('does not carry a checked immutable record into another catalog context', () => {
    const raw = product(),
      owned = immutableEngineeringSnapshot(raw),
      ctx = createProvisionalEngineeringContext(declaration(raw));
    assertEvaluationContext(ctx, [owned]);
    const other = product();
    other.ports![0]!.power_w = 77;
    const otherContext = createProvisionalEngineeringContext(declaration(other));
    expect(() => assertEvaluationContext(otherContext, [owned])).toThrow('escaped');
  });
});
