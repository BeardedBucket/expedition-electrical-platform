import { recordProof, type Observation } from '../../../scripts/architecture-proof.js';
import { verifySyntheticRecord } from './fixtures/verification.js';
import { evaluateEngineeringEnvelope } from '../src/engineering-envelope.js';
import { solarFixture as envelopeFixture } from './fixtures/engineering-envelope.js';
import {
  currentFunctionalRatingContext,
  evaluateFunctionalEngineering,
} from '../src/functional-engineering-evaluation.js';
import { prepareFunctionalProduct as prepareV1 } from '../src/engineering-functions-v1.js';
import { evaluateFunctionalPortRequirement } from '../src/functional-port-evaluation.js';
import {
  canonicalEngineeringContent,
  canonicalEngineeringDigest,
  canonicalLineageDigest,
  canonicalVerificationEventId,
  type CanonicalVerificationEvent,
} from '../src/canonical-verification.js';
import { describe, expect, it } from 'vitest';
import {
  prepareFunctionalProduct,
  type FunctionalEngineeringContext,
  type FunctionalEngineeringUse,
  type PeakDutyContract,
  functionalCheckStatus,
} from '../src/engineering-functions.js';
import { engineeringProfileErrors } from '../src/engineering-profile.js';
import {
  validateComponentLibraryRecord,
  type ComponentLibraryRecord,
} from '../src/component-library.js';
import type { SourceGroundedDraft, SourceGroundedFact } from '../src/source-grounded-draft.js';
import {
  evaluateInstalledSystem,
  parseEngineeringPassport,
  serializeEngineeringPassport,
} from '../src/engineering-passport.js';
import { generateArchitectures } from '../src/architecture-generation.js';
import {
  evaluateProductSelection,
  parseProductSelection,
  serializeProductSelection,
  bindProductSelection,
} from '../src/product-selection.js';
import { qualifyEngineeringProperty } from '../src/qualified-engineering-properties.js';
import {
  evaluateRecommendation,
  parseRecommendation,
  serializeRecommendation,
  type SystemHandoffOptions,
} from '../src/recommendation.js';
import { recommendationRequest } from './fixtures/recommendation.js';
import type { InstalledPvVoltage } from '../src/conditional-engineering.js';

// Portable project-authored numeric fixtures. No manufacturer claim, source
// acceptance or canonical verification event is fabricated by these tests.
const digest = 'sha256:' + 'a'.repeat(64);
const recordResidualProof = (id: string, value: unknown) => {
  if (process.env.EXPEDITION_RESIDUAL_PROOFS === '1')
    console.log('RESIDUAL_PROOF:' + JSON.stringify({ id, value }));
};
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
function record(
  kind: string,
  facts: SourceGroundedFact[],
  assertionBasis?: SourceGroundedDraft['assertion_basis'],
  ports?: SourceGroundedDraft['ports'],
): ComponentLibraryRecord {
  facts = facts.map((f, index) => ({
    ...f,
    id: 'fixture.' + kind + '.' + f.quantity + '.' + index,
  }));
  const draft: SourceGroundedDraft = {
    version: 'source-grounded-draft.v2',
    ...(assertionBasis ? { assertion_basis: assertionBasis } : {}),
    ...(ports ? { ports } : {}),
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

it('requires the fitted neutral bond configuration for each published AC mode', () => {
  const ratedBond = (
    mode: 'inversion' | 'charging',
    configured: boolean,
    value: 'Bond opens' | 'Bond closes',
  ) =>
    fact(mode === 'inversion' ? 'neutral_bond_inverting' : 'neutral_bond_charging', value, 'text', {
      mode,
      direction: 'output',
      electrical_domain: 'ac',
      basis: 'descriptive',
      conditions: [{ key: 'neutral_bond_configured', value: configured, unit: 'boolean' }],
    });
  const verified = verifySyntheticRecord({
    ...record(
      'multifunction',
      [
        ratedBond('inversion', true, 'Bond closes'),
        ratedBond('inversion', false, 'Bond opens'),
        ratedBond('charging', true, 'Bond opens'),
      ],
      'reviewed-source-assertions.v1',
    ),
    verification_status: 'verified',
  });
  const check = (mode: string, state?: 'open' | 'closed', configured?: boolean) => {
    const result = evaluateFunctionalEngineering(
      {
        version: 'functional-engineering.v2',
        ...currentFunctionalRatingContext,
        uses: [
          {
            id: 'fitted',
            instance_id: 'unit',
            function_id: verified.engineering_profile!.functional_model!.functions[0]!.id,
            mode,
            neutral_bond_state: state,
            neutral_bond_configured: configured,
            conditions: [],
          },
        ],
      },
      [{ id: 'unit', component_id: verified.id }],
      [verified],
    );
    const decision = result.checks.find(({ id }) => id === 'fitted.neutral_bond')!;
    return { status: functionalCheckStatus(decision, result.version), facts: decision.fact_ids };
  };
  expect(check('inversion', 'closed', true).status).toBe('satisfied');
  expect(check('inversion', 'open', true).status).toBe('blocked');
  expect(check('inversion', 'open', false).status).toBe('satisfied');
  expect(check('inversion', 'closed')).toEqual({ status: 'unresolved', facts: [] });
  expect(check('inversion', undefined, true).status).toBe('unresolved');
  expect(check('charging', 'open', true).status).toBe('satisfied');
  expect(check('charging', 'open', false)).toEqual({ status: 'unresolved', facts: [] });
});

it('compares competing range assertions pointwise without choosing an edition', () => {
  const pending = record(
    'dccharger',
    [
      fact('input_voltage_range', { min: 11, max: 31 }, 'V', { mode: 'vehicle_charging' }),
      fact('input_voltage_range', { min: 11, max: 35 }, 'V', { mode: 'vehicle_charging' }),
      fact('input_voltage_range', { min: 9, max: 32 }, 'V', { mode: 'solar_charging' }),
    ],
    'reviewed-source-assertions.v1',
  );
  const verified = verifySyntheticRecord({ ...pending, verification_status: 'verified' });
  const evaluate = (voltage: number, mode: string, component = verified) => {
    const result = evaluateFunctionalEngineering(
      {
        version: 'functional-engineering.v2',
        operating_point: 'electrical-operating-point.v1',
        uses: [
          {
            id: 'charge',
            instance_id: 'device',
            function_id: 'function.charge_controller',
            conditions: [],
            mode,
            input_voltage_v: voltage,
          },
        ],
      },
      [{ id: 'device', component_id: component.id }],
      [component],
    );
    const check = result.checks.find(({ id }) => id === 'charge.input_voltage')!;
    return { check, status: functionalCheckStatus(check, result.version) };
  };
  expect([31, 32, 35, 36].map((v) => evaluate(v, 'vehicle_charging').status)).toEqual([
    'satisfied',
    'unresolved',
    'unresolved',
    'blocked',
  ]);
  expect(evaluate(31, 'reverse').status).toBe('unresolved');
  expect(evaluate(32, 'solar_charging').status).toBe('satisfied');
  expect(evaluate(31, 'vehicle_charging', pending).status).toBe('unresolved');
  expect(evaluate(32, 'vehicle_charging').check.inputs).toMatchObject({
    source: null,
    source_comparisons: [
      { value: { min: 11, max: 31 }, comparison: false },
      { value: { min: 11, max: 35 }, comparison: true },
    ],
  });
});

it('projects standalone inversion without an AC source, transfer, or charging path', () => {
  const pending = record(
    'inverter',
    [
      fact('input_voltage_range', { min: 21.4, max: 33 }, 'V', { mode: 'inversion' }),
      fact('output_voltage_nominal', 120, 'V', {
        mode: 'inversion',
        basis: 'nominal',
        direction: 'output',
        electrical_domain: 'ac',
      }),
    ],
    'reviewed-source-assertions.v1',
  );
  expect(pending.capabilities?.map(({ type }) => type)).toEqual(['inversion']);
  expect(pending.power_paths).toEqual([
    expect.objectContaining({
      from_port: 'function.input',
      to_port: 'function.ac_output',
    }),
  ]);
});

it('uses only the active port and exact configured AC setting on an inverter-charger', () => {
  const pending = record(
    'multifunction',
    [
      fact('input_voltage_range', { min: 20, max: 30 }, 'V', { mode: 'inversion' }),
      fact('output_frequency_hz', 60, 'Hz', {
        mode: 'inversion',
        direction: 'output',
        electrical_domain: 'ac',
      }),
      ...[108, 110, 120].map((voltage) =>
        fact('output_voltage_nominal', voltage, 'V', {
          basis: 'nominal',
          direction: 'output',
          electrical_domain: 'ac',
          mode: 'inversion',
          conditions: [{ key: 'configured_output_voltage', value: voltage, unit: 'V' }],
        }),
      ),
    ],
    'reviewed-source-assertions.v1',
  );
  const verified = verifySyntheticRecord({ ...pending, verification_status: 'verified' });
  const fn = verified.engineering_profile!.functional_model!.functions[0]!;
  const path = verified.power_paths!.find((p) => p.id.endsWith('.invert'))!;
  const operatingPoint = (nominal: number, setting?: number): FunctionalEngineeringContext => ({
    version: 'functional-engineering.v2',
    uses: [
      {
        id: 'invert',
        instance_id: 'unit',
        function_id: fn.id,
        power_path_id: path.id,
        mode: 'inversion',
        input_voltage_v: 25,
        output_voltage_v: nominal,
        frequency_hz: 60,
        conditions:
          setting === undefined
            ? []
            : [{ key: 'configured_output_voltage', value: setting, unit: 'V' }],
      },
    ],
  });
  const proof = (port: string, nominal: number, setting?: number) =>
    evaluateFunctionalPortRequirement(
      operatingPoint(nominal, setting),
      [{ id: 'unit', component_id: verified.id }],
      [verified],
      'unit',
      port,
      'voltage',
      nominal,
    );
  expect(proof(path.from_port, 24, 120)?.status).toBe('satisfied');
  expect(proof(path.to_port, 120, 120)?.status).toBe('satisfied');
  expect(proof(path.to_port, 115, 110)?.status).toBe('blocked');
  expect(proof(path.to_port, 115, 115)?.status).toBe('unresolved');
  expect(proof(path.to_port, 120)?.status).toBe('unresolved');
  expect(
    proof(fn.interfaces.find((i) => i.role === 'ac_input')!.port_id, 120, 120),
  ).toBeUndefined();
  const mismatchedUse = operatingPoint(120, 120);
  mismatchedUse.uses[0]!.mode = 'charging';
  expect(
    evaluateFunctionalPortRequirement(
      mismatchedUse,
      [{ id: 'unit', component_id: verified.id }],
      [verified],
      'unit',
      path.from_port,
      'voltage',
      24,
    ),
  ).toBeUndefined();
  const passport = evaluateInstalledSystem(
    {
      assumptions: [],
      requirements: {
        id: 'fixture.configured-output',
        supplies: [],
        load_states: [],
        battery_banks: [],
        functional_engineering: operatingPoint(120, 120),
      },
      architecture: {
        installation: {
          schema_version: '1.0.0',
          id: 'fixture.configured-output',
          name: 'Configured inverter output',
          status: 'candidate',
          component_instances: [{ id: 'unit', component_id: verified.id, status: 'selected' }],
        },
        power_topology: {
          domains: [
            { id: 'house', kind: 'dc', nominal_voltage_v: 24 },
            { id: 'service', kind: 'ac', nominal_voltage_v: 120, frequency_hz: 60 },
          ],
          bindings: [
            { id: 'input', instance_id: 'unit', port_id: path.from_port, domain_id: 'house' },
            { id: 'output', instance_id: 'unit', port_id: path.to_port, domain_id: 'service' },
          ],
          edges: [],
        },
      },
    },
    [verified],
  );
  const binding = passport.decisions.find((d) => d.id === 'binding:output')!;
  expect(binding).toMatchObject({
    status: 'satisfied',
    inputs: {
      functional_proofs: [
        { check: { id: 'invert.output_voltage' }, source_fact_ids: [expect.any(String)] },
        { check: { id: 'invert.frequency' }, source_fact_ids: [expect.any(String)] },
      ],
    },
  });
  expect(
    passport.examined_evidence.some((e) =>
      binding.evidence_refs.some(
        (r) => r.evidence_id === e.id && e.path.endsWith('functional_model'),
      ),
    ),
  ).toBe(true);
});
it('retains an independent DC bus comparison through withdrawal and restoration [bus]', ({
  task,
}) => {
  const build = (high?: number, pending = false) => {
    const proposed = record(
      'mppt',
      [
        fact('charge_current', 22, 'A', {
          direction: 'output',
          basis: 'continuous',
          mode: 'charging',
        }),
        ...(high
          ? [
              fact('battery_operating_voltage_range', { min: 9, max: high }, 'V', {
                direction: 'output',
              }),
            ]
          : []),
      ],
      'reviewed-source-assertions.v1',
    );
    return pending
      ? proposed
      : verifySyntheticRecord({ ...proposed, verification_status: 'verified' });
  };
  const compare = (r: ComponentLibraryRecord, nominal: number, legacy = false) => {
    const u = use(r, {
      mode: 'charging',
      output_voltage_v: 27,
      required_rating_checks: ['battery_terminal_voltage'],
    });
    const input = { version: 'functional-engineering.v2' as const, uses: [u] };
    const port = r.engineering_profile!.functional_model!.functions[0]!.interfaces.find(
      (i) => i.role === 'battery',
    )!;
    return evaluateFunctionalPortRequirement(
      legacy ? input : currentFunctionalRatingContext(input),
      [{ id: 'device', component_id: r.id }],
      [r],
      'device',
      port.port_id,
      'voltage',
      nominal,
    )!;
  };
  const source = build(32);
  const scenarios = {
    nominal: compare(source, 24),
    adverse: compare(source, 36),
    absent: compare(build(), 24),
    withdrawn: compare(build(), 24),
    restored: compare(build(32), 24),
    pending: compare(build(32, true), 24),
    regulation: compare(source, 24, true),
  };
  expect(scenarios.nominal.source_fact_ids).toEqual([
    'fixture.mppt.battery_operating_voltage_range.1',
  ]);
  expect(scenarios.nominal.check.id).toBe('use.battery_terminal_voltage');
  expect(scenarios.regulation.check.id).toBe('use.output_voltage');
  expect(
    check(run(source, { mode: 'charging', output_voltage_v: 27 }), 'output_voltage')?.truth,
  ).toBe('UNKNOWN');
  expect(compare(build(20), 24).status).toBe('blocked');
  recordProof(
    task,
    'bus',
    Object.entries(scenarios).map(([id, proof]) => ({
      scenario: 'controller',
      id,
      result: proof.status,
      evidence: [proof.check.id, ...proof.source_fact_ids],
    })),
  );
});
it('checks a controller battery terminal range independently of regulated output', () => {
  const pending = record(
    'mppt',
    [
      fact('battery_operating_voltage_range', { min: 8, max: 72 }, 'V', {
        direction: 'output',
      }),
    ],
    'reviewed-source-assertions.v1',
  );
  const verified = verifySyntheticRecord({ ...pending, verification_status: 'verified' });
  const voltages = (voltage: number) => {
    const result = evaluateFunctionalEngineering(
      {
        version: 'functional-engineering.v2',
        uses: [use(verified, { mode: 'charging', output_voltage_v: voltage })],
      },
      [{ id: 'device', component_id: verified.id }],
      [verified],
    );
    return ['battery_terminal_voltage', 'output_voltage'].map((predicate) =>
      functionalCheckStatus(
        result.checks.find((c) => c.id === 'use.' + predicate)!,
        result.version,
      ),
    );
  };
  expect(voltages(72)).toEqual(['satisfied', 'unresolved']);
  expect(voltages(73)).toEqual(['blocked', 'unresolved']);
});
const converter = () =>
  record('converter', [
    fact('input_voltage_range', { min: 16.8, max: 33.6 }, 'V'),
    fact('output_voltage_range', { min: 9, max: 14 }, 'V', { direction: 'output' }),
    fact('output_power', 120, 'W', { basis: 'continuous', direction: 'output' }),
    fact('output_current', 10, 'A', { basis: 'continuous', direction: 'output' }),
    fact('internal_power_direction', 'Unidirectional DC input to DC output; forward only', 'text', {
      basis: 'descriptive',
      direction: 'none',
      electrical_domain: 'none',
    }),
  ]);
const typedPeak = (c: ComponentLibraryRecord): PeakDutyContract => {
  const d = c.engineering_profile!.source_specification!;
  const ratings = d.facts.filter((f) => f.basis === 'peak');
  const base = d.facts.filter((f) => f.basis === 'continuous' && !f.unresolved_conditions.length);
  return {
    version: 'peak-duty.v2',
    source_id: d.sources[0]!.id,
    context_digest: d.sources[0]!.content_digest,
    model: d.product.model,
    source_fact_ids: d.facts.filter((f) => f.quantity === 'peak_loading_pattern').map((f) => f.id),
    rating_fact_ids: ratings.map((f) => f.id),
    continuous_rating_fact_ids: base.map((f) => f.id),
    peak_duration_s: 3,
    peak_fraction_of_continuous: 1.5,
    recovery_alternatives: [
      { minimum_duration_s: 100, maximum_load_fraction: 1 },
      { minimum_duration_s: 10, maximum_load_fraction: 0.4 },
    ],
    reference_conditions: [{ key: 'load', value: 'rated', unit: 'text' }],
    validity: { mode: 'conversion', domain: 'dc', direction: 'output', conditions: [] },
    unresolved_conditions: [],
    hold_resolutions: ratings
      .filter((f) => f.unresolved_conditions.length)
      .map((f) => ({
        fact_id: f.id,
        source_conditions: [...f.unresolved_conditions],
        resolution: 'duty_and_reference_contract',
      })),
  };
};
const use = (
  r: ComponentLibraryRecord,
  patch: Partial<FunctionalEngineeringUse> = {},
): FunctionalEngineeringUse => ({
  id: 'use',
  instance_id: 'device',
  function_id: r.engineering_profile!.functional_model!.functions[0]!.id,
  conditions: [],
  ...patch,
});
function run(r: ComponentLibraryRecord, patch: Partial<FunctionalEngineeringUse> = {}) {
  return evaluateFunctionalEngineering(
    { version: 'functional-engineering.v2', uses: [use(r, patch)] },
    [{ id: 'device', component_id: r.id }],
    [r],
  );
}
const check = (r: ReturnType<typeof run>, suffix: string) =>
  r.checks.find((c) => c.id === 'use.' + suffix);

it('keeps loaded input-current and required frequency decisions through independent premise withdrawals', () => {
  const inverter = record('inverter', [
    fact('input_current_max', 20, 'A', {
      basis: 'absolute',
      mode: 'inversion',
      conditions: [{ key: 'ambient_temperature_c', unit: 'degC', value: 30 }],
    }),
    fact('output_frequency_hz', 60, 'Hz', {
      direction: 'output',
      electrical_domain: 'ac',
      mode: 'inversion',
      conditions: [{ key: 'output_frequency_setting', unit: 'Hz', value: 60 }],
    }),
  ]);
  const point = use(inverter, {
    mode: 'inversion',
    input_voltage_v: 24,
    output_power_w: 240,
    frequency_hz: 60,
    required_rating_checks: ['ac_frequency'],
    efficiency_assumption: { fraction: 0.8, rationale: 'Modeled loaded operating point' },
    temperature_point: 'ambient',
    temperature_c: 30,
  });
  const runPoint = (patch: Partial<FunctionalEngineeringUse> = {}) =>
    evaluateFunctionalEngineering(
      currentFunctionalRatingContext({
        version: 'functional-engineering.v2',
        uses: [{ ...point, ...patch }],
      }),
      [{ id: 'device', component_id: inverter.id }],
      [inverter],
    );
  expect(check(runPoint(), 'dc_input_current')?.inputs).toMatchObject({ actual: 12.5 });
  expect(check(runPoint({ temperature_c: undefined }), 'dc_input_current')).toMatchObject({
    truth: 'UNKNOWN',
    inputs: { actual: 12.5 },
  });
  const noLoss = runPoint({ efficiency_assumption: undefined });
  expect(check(noLoss, 'dc_input_current')).toMatchObject({
    truth: 'UNKNOWN',
    cause: 'MISSING_INSTALLED_INPUT',
    reason: expect.stringContaining('loaded-efficiency'),
  });
  expect(check(noLoss, 'efficiency')?.truth).toBe('UNKNOWN');
  expect(check(runPoint(), 'frequency')?.truth).toBe('UNKNOWN');
  const configured = [{ key: 'output_frequency_setting', unit: 'Hz', value: 60 }];
  expect(check(runPoint({ conditions: configured }), 'frequency')?.truth).toBe('YES');
  expect(check(runPoint({ frequency_hz: 50, conditions: configured }), 'frequency')?.truth).toBe(
    'NO',
  );
  expect(
    check(runPoint({ frequency_hz: undefined, conditions: configured }), 'frequency')?.reason,
  ).toContain('requested AC frequency');
  expect(
    check(runPoint({ frequency_hz: undefined, required_rating_checks: undefined }), 'frequency'),
  ).toBeUndefined();
});

it('binds explicit typed duty to the exact published text condition in current evaluation', () => {
  const battery = record('battery', [
    fact('discharge_current', 100, 'A', {
      basis: 'continuous',
      mode: 'discharge',
      direction: 'output',
      conditions: [{ key: 'duty', unit: 'text', value: 'continuous' }],
    }),
  ]);
  const point = use(battery, { direction: 'forward', mode: 'discharge', current_a: 6.25 });
  const evaluate = (patch: Partial<FunctionalEngineeringUse>) =>
    check(
      evaluateFunctionalEngineering(
        currentFunctionalRatingContext({
          version: 'functional-engineering.v2',
          uses: [{ ...point, ...patch }],
        }),
        [{ id: 'device', component_id: battery.id }],
        [battery],
      ),
      'current',
    );
  const textDuty = { key: 'duty', unit: 'text', value: 'continuous' };
  const typed = evaluate({ rating_basis: 'continuous' });
  expect(typed).toMatchObject({
    truth: 'YES',
    inputs: { actual: 6.25, source: 100 },
    rating_applicability: {
      ratings: [{ conditions: [{ key: 'duty', operating: 'continuous', status: 'covered' }] }],
    },
  });
  expect(evaluate({ conditions: [textDuty] })).toEqual(typed);
  expect(evaluate({ conditions: [textDuty], rating_basis: 'continuous' })).toEqual(typed);
  expect(evaluate({ duration_s: 10 })?.truth).toBe('UNKNOWN');
  expect(evaluate({ rating_basis: 'peak', duration_s: 1 })?.truth).toBe('UNKNOWN');
  expect(() => evaluate({ conditions: [textDuty], rating_basis: 'peak' })).toThrow(
    /conflicts.*duty/,
  );
  expect(evaluate({ rating_basis: 'continuous', current_a: 101 })?.truth).toBe('NO');
  expect(check(run(battery, { ...point, rating_basis: 'continuous' }), 'current')?.truth).toBe(
    'UNKNOWN',
  );
});

it('compares only explicitly requested nominal DC sides with independent same-publication witnesses', () => {
  const input = fact('input_voltage_nominal', 24, 'V', {
    basis: 'nominal',
    locator: 'side A nominal',
  });
  const witness = fact('dc_input_class_witness', 24, 'V', {
    basis: 'descriptive',
    locator: 'DC V (in)',
  });
  const output = fact('output_voltage_nominal', 12, 'V', {
    basis: 'nominal',
    direction: 'output',
    locator: 'side B nominal',
  });
  const other = fact('dc_output_class_witness', 12, 'V', {
    basis: 'descriptive',
    direction: 'output',
    locator: 'DC V (out)',
  });
  const fixture = (...inputs: SourceGroundedFact[]) =>
    verifySyntheticRecord({
      ...record('dccharger', [output, other, ...inputs], 'reviewed-source-assertions.v1'),
      verification_status: 'verified',
    });
  const point = (v: number) => ({
    mode: 'charging',
    conditions: [
      { key: 'nominal_dc_input_v', value: v, unit: 'V' },
      { key: 'nominal_dc_output_v', value: 12, unit: 'V' },
    ],
  });
  const complete = fixture(input, witness);
  const ok = run(complete, point(24));
  expect(check(ok, 'input_dc_class')?.truth).toBe('YES');
  expect(check(ok, 'output_dc_class')?.truth).toBe('YES');
  expect(check(ok, 'input_voltage')?.truth).not.toBe('YES');
  expect(check(ok, 'output_voltage')?.truth).not.toBe('YES');
  expect(check(run(complete, point(12)), 'input_dc_class')?.truth).toBe('NO');
  expect(
    check(run(complete, { ...point(24), direction: 'reverse' }), 'input_dc_class')?.truth,
  ).toBe('UNKNOWN');
  expect(check(run(complete, { ...point(24), mode: undefined }), 'input_dc_class')?.truth).toBe(
    'UNKNOWN',
  );
  expect(
    check(run(complete, { mode: 'charging', input_voltage_v: 24 }), 'input_dc_class'),
  ).toBeUndefined();
  for (const f of [
    fixture(witness),
    fixture(input),
    fixture(input, { ...witness, locator: input.locator }),
    fixture(input, {
      ...witness,
      original: { ...witness.original, value: '12' },
      normalized: { value: 12, unit: 'V' },
    }),
  ]) {
    const result = run(f, point(24));
    expect(check(result, 'input_dc_class')?.truth).toBe('UNKNOWN');
    expect(check(result, 'output_dc_class')).toEqual(check(ok, 'output_dc_class'));
  }
});

it('keeps required DC input, battery terminal and regulated AC tolerance decisions when ratings are withheld', () => {
  const basis = 'reviewed-source-assertions.v1';
  const inverterCurrent = fact('input_current_max', 20, 'A', {
    basis: 'absolute',
    mode: 'inversion',
    conditions: [{ key: 'ambient_temperature_c', unit: 'degC', value: 30 }],
  });
  const band = fact('output_voltage_tolerance_range', { min: 118, max: 122 }, 'V', {
    direction: 'output',
    electrical_domain: 'ac',
    mode: 'inversion',
  });
  const nominal = fact('output_voltage_nominal', 120, 'V', {
    basis: 'nominal',
    direction: 'output',
    electrical_domain: 'ac',
    mode: 'inversion',
  });
  const verified = (kind: string, rows: SourceGroundedFact[]) =>
    verifySyntheticRecord({ ...record(kind, rows, basis), verification_status: 'verified' });
  const inversionPoint: Partial<FunctionalEngineeringUse> = {
    mode: 'inversion',
    input_voltage_v: 24,
    output_voltage_v: 120,
    output_power_w: 240,
    efficiency_assumption: { fraction: 1, rationale: 'Synthetic conversion premise' },
    temperature_point: 'ambient',
    temperature_c: 30,
    required_rating_checks: ['maximum_dc_input_current', 'ac_output_voltage_tolerance'],
  };
  const inverter = verified('inverter', [inverterCurrent, nominal, band]);
  expect(check(run(inverter, inversionPoint), 'dc_input_current')?.truth).toBe('YES');
  expect(
    check(run(inverter, { ...inversionPoint, output_power_w: 504 }), 'dc_input_current')?.truth,
  ).toBe('NO');
  expect(
    check(run(inverter, { ...inversionPoint, temperature_c: undefined }), 'dc_input_current')
      ?.truth,
  ).toBe('UNKNOWN');
  const wrongMode = verified('inverter', [{ ...inverterCurrent, mode: 'charging' }, nominal, band]);
  expect(check(run(wrongMode, inversionPoint), 'dc_input_current')?.truth).toBe('UNKNOWN');
  const withdrawn = run(verified('inverter', [nominal]), inversionPoint);
  expect(check(withdrawn, 'dc_input_current')?.cause).toBe('SOURCE_NOT_ESTABLISHED');
  expect(check(withdrawn, 'output_voltage')?.cause).toBe('SOURCE_NOT_ESTABLISHED');

  const terminal = fact('battery_operating_voltage_range', { min: 8, max: 60 }, 'V', {
    direction: 'output',
    mode: 'charging',
  });
  const chargePoint: Partial<FunctionalEngineeringUse> = {
    mode: 'charging',
    output_voltage_v: 26,
    required_rating_checks: ['battery_terminal_voltage'],
  };
  const controller = verified('mppt', [terminal]);
  expect(check(run(controller, chargePoint), 'battery_terminal_voltage')?.truth).toBe('YES');
  expect(
    check(run(controller, { ...chargePoint, output_voltage_v: 61 }), 'battery_terminal_voltage')
      ?.truth,
  ).toBe('NO');
  expect(check(run(verified('mppt', []), chargePoint), 'battery_terminal_voltage')?.cause).toBe(
    'SOURCE_NOT_ESTABLISHED',
  );
});

describe('independent controller output ratings', () => {
  const rated = (quantity: string, magnitude: number, voltage?: number) =>
    fact(quantity, magnitude, quantity === 'charge_power_limit' ? 'W' : 'A', {
      mode: quantity === 'rated_discharge_current' ? 'load_output' : 'charging',
      basis: 'rated',
      direction: 'output',
      conditions:
        voltage === undefined ? [] : [{ key: 'battery_voltage_v', value: voltage, unit: 'V' }],
    });
  const low = rated('charge_power_limit', 320, 12);
  const high = rated('charge_power_limit', 640, 24);
  const current = rated('rated_charge_current', 25);
  const discharge = rated('rated_discharge_current', 16);
  const battery = fact('functional_terminal_role', 'charge_controller.battery', 'text', {
    basis: 'descriptive',
    direction: 'bidirectional',
  });
  const load = fact('functional_terminal_role', 'charge_controller.load', 'text', {
    basis: 'descriptive',
    direction: 'output',
  });
  const controller = (
    ratings: SourceGroundedFact[],
    batteryRole: SourceGroundedFact | null = battery,
    loadRole: SourceGroundedFact | null = load,
  ) => {
    const terminals = [batteryRole, loadRole].filter((entry) => entry !== null);
    return record(
      'mppt',
      [...terminals, ...ratings],
      'reviewed-source-assertions.v1',
      terminals.map((terminal, index) => ({
        id: terminal === batteryRole ? 'storage' : 'auxiliary',
        label: String(terminal.normalized.value),
        domain: 'dc',
        direction: terminal.direction === 'bidirectional' ? 'bidirectional' : 'output',
        source_fact_ids: ['fixture.mppt.functional_terminal_role.' + index],
      })),
    );
  };
  const at = (
    proposal: ComponentLibraryRecord,
    patch: Partial<FunctionalEngineeringUse> = {},
    verified = true,
  ) => {
    const source = verified
      ? verifySyntheticRecord({ ...proposal, verification_status: 'verified' as const })
      : proposal;
    return evaluateFunctionalEngineering(
      currentFunctionalRatingContext({
        version: 'functional-engineering.v2',
        uses: [
          use(source, {
            mode: 'charging',
            current_a: 25,
            output_power_w: 320,
            output_voltage_v: 13.8,
            battery_nominal_voltage_v: 12,
            required_rating_checks: ['rated_charging_current', 'rated_charging_power'],
            ...patch,
          }),
        ],
      }),
      [{ id: 'device', component_id: source.id }],
      [source],
    );
  };
  it('binds the exact nominal class and battery terminal without inferring regulation, duty or authority', () => {
    const source = controller([low, high, current, discharge]);
    const point = at(source);
    expect(check(point, 'rated_charging_power')).toMatchObject({
      truth: 'YES',
      inputs: { actual: 320, source: 320, port_id: 'source.storage', basis: 'rated' },
      rating_applicability: {
        selected_fact_ids: ['fixture.mppt.charge_power_limit.2'],
        ratings: [{ state: 'applied' }, { state: 'outside_scope' }],
      },
    });
    expect(check(point, 'rated_charging_power')!.fact_ids).toContain(
      'fixture.mppt.functional_terminal_role.0',
    );
    expect(functionalCheckStatus(check(point, 'rated_charging_current')!, point.version)).toBe(
      'satisfied',
    );
    const provisional = at(source, {}, false);
    expect(
      functionalCheckStatus(check(provisional, 'rated_charging_current')!, provisional.version),
    ).toBe('unresolved');
    for (const suffix of ['current', 'real_power', 'output_voltage'])
      expect(check(point, suffix)?.truth).toBe('UNKNOWN');
    expect(check(point, 'rated_discharge_current')).toBeUndefined();
    const highPoint = at(source, {
      mode: 'solar_charging',
      battery_nominal_voltage_v: 24,
      output_power_w: 640,
      output_voltage_v: 27,
    });
    expect(check(highPoint, 'rated_charging_power')).toMatchObject({
      truth: 'YES',
      inputs: { source: 640 },
    });
    expect(check(at(source, { output_power_w: 321 }), 'rated_charging_power')?.truth).toBe('NO');
    expect(check(at(source, { rating_basis: 'peak' }), 'rated_charging_power')).toMatchObject({
      truth: 'UNKNOWN',
      reason: expect.stringContaining('peak'),
    });
    expect(
      check(
        at(source, { conditions: [{ key: 'duty', value: 'peak', unit: 'text' }] }),
        'rated_charging_current',
      )?.truth,
    ).toBe('UNKNOWN');
    expect(check(at(source, { current_a: 26 }), 'rated_charging_current')?.truth).toBe('NO');
    expect(at(source, { current_a: 26 }).diagnostic_status).toBe('BLOCKED');
  });

  it('retains withdrawn checks without moving a load, class, condition or continuous rating', () => {
    const source = controller([low, high, current]);
    const missing = at(source, { battery_nominal_voltage_v: undefined, output_voltage_v: 12 });
    expect(check(missing, 'rated_charging_power')).toMatchObject({
      truth: 'UNKNOWN',
      reason: expect.stringContaining('battery_voltage_v'),
    });
    expect(check(missing, 'rated_charging_current')?.truth).toBe('YES');
    expect(
      check(at(source, { battery_nominal_voltage_v: 48 }), 'rated_charging_power')?.truth,
    ).toBe('UNKNOWN');
    expect(check(at(controller([high, current])), 'rated_charging_power')?.truth).toBe('UNKNOWN');
    expect(check(at(controller([low, high])), 'rated_charging_current')?.cause).toBe(
      'SOURCE_NOT_ESTABLISHED',
    );
    expect(check(at(controller([low, high])), 'rated_charging_power')?.truth).toBe('YES');
    expect(check(at(controller([current], null)), 'rated_charging_current')?.cause).toBe(
      'FUNCTION_OR_PORT_CONTRACT_GAP',
    );
    for (const patch of [
      { mode: undefined },
      { mode: 'vehicle_charging' },
      { direction: 'reverse' as const },
    ])
      expect(check(at(source, patch), 'rated_charging_current')?.truth).toBe('UNKNOWN');
    const conditional = {
      ...current,
      conditions: [{ key: 'ambient_max_c', value: 35, unit: 'degC' }],
    };
    expect(check(at(controller([conditional])), 'rated_charging_current')?.truth).toBe('UNKNOWN');
    expect(
      check(
        at(controller([conditional]), { temperature_point: 'ambient', temperature_c: 35 }),
        'rated_charging_current',
      )?.truth,
    ).toBe('YES');
    expect(
      check(at(controller([current, rated('rated_charge_current', 28)])), 'rated_charging_current')
        ?.truth,
    ).toBe('UNKNOWN');
    expect(qualifyEngineeringProperty(rated('charge_power_limit', 320)).typed).toBe(false);
    expect(qualifyEngineeringProperty({ ...current, direction: 'input' }).typed).toBe(false);
    expect(qualifyEngineeringProperty({ ...current, basis: 'continuous' }).typed).toBe(false);
    expect(qualifyEngineeringProperty({ ...current, mode: 'load_output' }).typed).toBe(false);
    const regulated = controller(
      [
        low,
        current,
        fact('charge_current', 30, 'A', {
          direction: 'output',
          basis: 'continuous',
          mode: 'charging',
        }),
        fact('output_voltage_range', { min: 12, max: 15 }, 'V', { direction: 'output' }),
      ],
      { ...battery, direction: 'output' },
    );
    const exceeded = at(regulated, { current_a: 26, output_power_w: 358.8 });
    expect(check(exceeded, 'current')?.truth).toBe('NO');
    expect(check(exceeded, 'real_power')?.truth).toBe('NO');
  });

  it('requires an MPPT function and its named PV input while retaining the separate array obligation', () => {
    const prepared = (kind: string, includeInput: boolean) => {
      const identifier = 'fixture.' + kind + '.functional_terminal_role.';
      return record(
        kind,
        [
          battery,
          fact('functional_terminal_role', 'charge_controller.input', 'text', {
            basis: 'descriptive',
          }),
          low,
          current,
        ],
        'reviewed-source-assertions.v1',
        [
          {
            id: 'storage',
            label: 'Battery',
            domain: 'dc',
            direction: 'bidirectional',
            source_fact_ids: [identifier + '0'],
          },
          ...(includeInput
            ? [
                {
                  id: 'pv',
                  label: 'Source',
                  domain: 'dc' as const,
                  direction: 'input' as const,
                  source_fact_ids: [identifier + '1'],
                },
              ]
            : []),
        ],
      );
    };
    const mppt = prepared('mppt', true);
    expect(mppt.power_paths).toContainEqual(
      expect.objectContaining({
        from_port: 'source.pv',
        to_port: 'source.storage',
        capability_id: 'function.charge_controller.solar',
      }),
    );
    expect(mppt.capabilities?.some((c) => c.type === 'solar_energy_conversion')).toBe(true);
    expect(check(at(mppt), 'pv_array')?.truth).toBe('UNKNOWN');
    expect(check(at(mppt), 'input_voltage')?.truth).toBe('UNKNOWN');
    const withdrawn = prepared('mppt', false);
    expect(withdrawn.power_paths).toEqual([]);
    expect(withdrawn.capabilities?.some((c) => c.type === 'dc_to_dc_conversion')).toBe(false);
    expect(check(at(withdrawn), 'pv_array')).toMatchObject({
      truth: 'UNKNOWN',
      reason: expect.stringContaining('PV input terminal'),
    });
    expect(check(at(withdrawn), 'rated_charging_power')?.truth).toBe('YES');
    const other = prepared('dccharger', true);
    expect(other.capabilities?.some((c) => c.type === 'solar_energy_conversion')).toBe(false);
    expect(check(at(other), 'pv_array')).toBeUndefined();
  });
  it('isolates a separately supported load output from the charging capability and paths', () => {
    const source = controller([
      current,
      discharge,
      fact('output_voltage_range', { min: 12, max: 15 }, 'V', { direction: 'output' }),
    ]);
    const operation: Partial<FunctionalEngineeringUse> = {
      mode: 'load_output',
      current_a: 16,
      output_power_w: undefined,
      required_rating_checks: ['rated_discharge_current'],
    };
    const result = at(source, operation);
    expect(check(result, 'rated_discharge_current')).toMatchObject({
      truth: 'YES',
      inputs: { source: 16, port_id: 'source.auxiliary' },
    });
    expect(check(result, 'rated_charging_current')).toBeUndefined();
    expect(check(result, 'load_delivery')?.truth).toBe('UNKNOWN');
    expect(
      check(at(source, { ...operation, current_a: 17 }), 'rated_discharge_current')?.truth,
    ).toBe('NO');
    expect(check(at(controller([current]), operation), 'rated_discharge_current')?.cause).toBe(
      'SOURCE_NOT_ESTABLISHED',
    );
    expect(
      check(
        at(controller([current, discharge], battery, null), operation),
        'rated_discharge_current',
      )?.cause,
    ).toBe('FUNCTION_OR_PORT_CONTRACT_GAP');
    expect(
      check(at(source, { ...operation, mode: 'charging' }), 'rated_discharge_current')?.truth,
    ).toBe('UNKNOWN');
    expect(source.ports?.find((p) => p.id === 'source.auxiliary')?.voltage_v).toBeUndefined();
    expect(source.power_paths?.some((p) => p.to_port === 'source.auxiliary')).toBe(false);
    expect(
      evaluateFunctionalPortRequirement(
        {
          version: 'functional-engineering.v2',
          uses: [use(source, { mode: 'charging', output_voltage_v: 13 })],
        },
        [{ id: 'device', component_id: source.id }],
        [source],
        'device',
        'source.auxiliary',
        'voltage',
        13,
      ),
    ).toBeUndefined();
  });
});

describe('source-bound DC input comparisons', () => {
  const device = (
    kind: 'inverter' | 'distribution',
    ratings: SourceGroundedFact[],
    role?: string,
  ) => {
    const terminal = role
      ? [fact('functional_terminal_role', role, 'text', { basis: 'descriptive' })]
      : [];
    return verifySyntheticRecord({
      ...record(
        kind,
        [...terminal, ...ratings],
        'reviewed-source-assertions.v1',
        role
          ? [
              {
                id: 'feed',
                label: 'Feed',
                domain: 'dc',
                direction: 'input',
                source_fact_ids: ['fixture.' + kind + '.functional_terminal_role.0'],
              },
            ]
          : undefined,
      ),
      verification_status: 'verified' as const,
    });
  };
  const at = (source: ComponentLibraryRecord, patch: Partial<FunctionalEngineeringUse>) =>
    evaluateFunctionalEngineering(
      currentFunctionalRatingContext({
        version: 'functional-engineering.v2',
        uses: [use(source, patch)],
      }),
      [{ id: 'device', component_id: source.id }],
      [source],
    );
  it('compares published continuous inversion draw with the available DC input budget only', () => {
    const draw = fact('continuous_dc_draw', 48, 'A', { basis: 'continuous', mode: 'inversion' });
    const source = device('inverter', [draw], 'inverter.input');
    const available = (value: number) => [
      { key: 'available_dc_input_current_a', value, unit: 'A' },
    ];
    const point: Partial<FunctionalEngineeringUse> = {
      mode: 'inversion',
      rating_basis: 'continuous',
      conditions: available(48),
      required_rating_checks: ['continuous_dc_draw', 'maximum_dc_input_current'],
    };
    const result = at(source, point);
    expect(check(result, 'continuous_dc_draw')).toMatchObject({
      truth: 'YES',
      inputs: { available_a: 48, published_draw_a: 48, port_id: 'source.feed' },
    });
    expect(check(result, 'dc_input_current')?.truth).toBe('UNKNOWN');
    expect(
      check(at(source, { ...point, conditions: available(47) }), 'continuous_dc_draw')?.truth,
    ).toBe('NO');
    for (const patch of [
      { rating_basis: undefined },
      { rating_basis: 'peak' as const },
      { conditions: [] },
      { mode: 'charging' },
    ])
      expect(check(at(source, { ...point, ...patch }), 'continuous_dc_draw')?.truth).toBe(
        'UNKNOWN',
      );
    expect(check(at(device('inverter', [draw]), point), 'continuous_dc_draw')?.cause).toBe(
      'FUNCTION_OR_PORT_CONTRACT_GAP',
    );
    expect(
      check(at(device('inverter', [], 'inverter.input'), point), 'continuous_dc_draw')?.cause,
    ).toBe('SOURCE_NOT_ESTABLISHED');
    expect(qualifyEngineeringProperty({ ...draw, basis: 'absolute' }).typed).toBe(false);
    expect(qualifyEngineeringProperty({ ...draw, direction: 'output' }).typed).toBe(false);
  });
  it('compares concurrent distribution demand without inventing outlets or protection', () => {
    const maximum = fact('maximum_total_current', 32, 'A', {
      direction: 'output',
      basis: 'absolute',
    });
    const source = device('distribution', [maximum]);
    const trial = (a: number, record = source) =>
      at(record, { concurrent_branch_currents_a: [16, a] });
    expect(check(trial(16), 'total_current')?.truth).toBe('YES');
    expect(check(trial(17), 'total_current')?.truth).toBe('NO');
    expect(check(trial(16), 'branch_protection')?.truth).toBe('UNKNOWN');
    expect(check(trial(16), 'branch_budget')?.truth).toBe('UNKNOWN');
    expect(check(trial(17, device('distribution', [])), 'total_current')?.truth).toBe('UNKNOWN');
    expect(check(at(source, { current_a: 33 }), 'total_current')).toBeUndefined();
    expect(check(trial(17, device('inverter', [maximum])), 'total_current')).toBeUndefined();
  });
  it('limits only the positive distribution input voltage and retains its source obligation', () => {
    const ceiling = fact('supply_voltage_ceiling', 32, 'V', { basis: 'absolute' });
    const source = device('distribution', [ceiling], 'distribution.input');
    const point = (input_voltage_v?: number, input = source) =>
      check(
        at(input, { input_voltage_v, required_rating_checks: ['supply_ceiling'] }),
        'supply_ceiling',
      );
    expect(point(32)?.truth).toBe('YES');
    expect(point(33)?.truth).toBe('NO');
    expect(point(0)?.truth).toBe('UNKNOWN');
    expect(point()?.truth).toBe('UNKNOWN');
    expect(point(32, device('distribution', [], 'distribution.input'))?.cause).toBe(
      'SOURCE_NOT_ESTABLISHED',
    );
    expect(point(32, device('inverter', [ceiling], 'inverter.input'))?.truth).toBe('UNKNOWN');
    expect(point(32, device('distribution', [ceiling], 'distribution.branches'))?.truth).toBe(
      'UNKNOWN',
    );
    expect(check(at(source, { output_power_w: 100 }), 'supply_ceiling')).toBeUndefined();
  });
  it('computes a strict no-load power bound only at explicit zero output and measured ambient', () => {
    const idle = fact('no_load_current_less_than', 250, 'mA', {
      mode: 'inversion',
      basis: 'measurement',
      conditions: [
        { key: 'ambient_temperature_c', value: 23, unit: 'degC' },
        { key: 'output_power_w', value: 0, unit: 'W' },
      ],
    });
    const source = device('inverter', [idle], 'inverter.input');
    const point: Partial<FunctionalEngineeringUse> = {
      mode: 'inversion',
      output_power_w: 0,
      input_voltage_v: 24,
      temperature_c: 23,
      temperature_point: 'ambient',
      required_rating_checks: ['no_load_bound'],
    };
    const result = at(source, point);
    expect(check(result, 'no_load_bound')).toMatchObject({
      truth: 'YES',
      inputs: { power_w_upper: 6, relation: 'less_than' },
    });
    expect(result.calculations.find((c) => c.id === 'use.no_load_power_upper')).toMatchObject({
      value: 6,
      unit: 'W',
      relation: 'less_than',
    });
    expect(check(result, 'supply_draw')).toBeUndefined();
    for (const patch of [
      { mode: 'charging' },
      { output_power_w: undefined },
      { output_power_w: 5 },
      { input_voltage_v: 0 },
      { current_a: 1 },
      { apparent_power_va: 2 },
      { temperature_point: 'case' as const },
      { temperature_c: 22 },
      { conditions: [{ key: 'output_power_w', unit: 'W', value: 1 }] },
      { output_power_w: 5, conditions: [{ key: 'output_power_w', unit: 'W', value: 0 }] },
    ]) {
      const held = at(source, { ...point, ...patch });
      expect(check(held, 'no_load_bound')?.truth).toBe('UNKNOWN');
      expect(check(held, 'supply_draw')).toBeUndefined();
      expect(held.calculations.some((c) => c.id === 'use.no_load_power_upper')).toBe(false);
    }
    expect(check(at(device('inverter', [], 'inverter.input'), point), 'no_load_bound')?.cause).toBe(
      'SOURCE_NOT_ESTABLISHED',
    );
    const legacy = at(device('inverter', [{ ...idle, conditions: [] }]), {
      ...point,
      required_rating_checks: undefined,
    });
    expect(check(legacy, 'no_load_bound')).toBeUndefined();
    expect(check(legacy, 'supply_draw')?.truth).toBe('YES');
  });
});

it('keeps the published maximum AC current and operating ambient obligations visible', () => {
  const ambient = fact('ambient_temperature_range', { min: -20, max: 40 }, 'degC', {
    direction: 'none',
    electrical_domain: 'none',
  });
  const current = fact('output_current_max', 10, 'A', {
    direction: 'output',
    electrical_domain: 'ac',
    mode: 'inversion',
    conditions: [
      { key: 'ambient_temperature_c', value: 25, unit: 'degC' },
      { key: 'power_factor', value: 1, unit: 'fraction' },
      { key: 'load_kind', value: 'resistive', unit: 'text' },
    ],
  });
  const qualifiedOutput = fact('output_current', 9, 'A', {
    direction: 'output',
    electrical_domain: 'ac',
    mode: 'inversion',
  });
  const at = (facts: SourceGroundedFact[], patch: Partial<FunctionalEngineeringUse> = {}) => {
    const r = verifySyntheticRecord({
      ...record('inverter', facts, 'reviewed-source-assertions.v1'),
      verification_status: 'verified',
    });
    const result = run(r, {
      mode: 'inversion',
      current_a: 0.5,
      temperature_c: 25,
      temperature_point: 'ambient',
      power_factor: 1,
      conditions: [{ key: 'load_kind', value: 'resistive', unit: 'text' }],
      required_rating_checks: ['ambient', 'maximum_ac_output_current'],
      ...patch,
    });
    return (suffix: string) => check(result, suffix)!;
  };
  expect(at([ambient, current])('output_current')).toMatchObject({
    truth: 'YES',
    inputs: { actual: 0.5, source: 10 },
  });
  expect(at([ambient, current], { current_a: 11 })('output_current').truth).toBe('NO');
  expect(at([ambient, current], { power_factor: undefined })('output_current').truth).toBe(
    'UNKNOWN',
  );
  expect(at([ambient, current], { conditions: [] })('output_current').truth).toBe('UNKNOWN');
  expect(at([ambient, current], { temperature_point: 'case' })('output_current').truth).toBe(
    'UNKNOWN',
  );
  expect(at([ambient, current], { temperature_c: 30 })('output_current').truth).toBe('UNKNOWN');
  expect(at([ambient, qualifiedOutput])('output_current').cause).toBe('SOURCE_NOT_ESTABLISHED');
  expect(at([ambient, qualifiedOutput])('qualified_output_current').truth).toBe('YES');
  expect(at([ambient, current])('ambient').truth).toBe('YES');
  expect(at([ambient, current], { temperature_c: 41 })('ambient').truth).toBe('NO');
  expect(at([ambient, current], { temperature_point: 'case' })('ambient').truth).toBe('UNKNOWN');
  expect(at([current])('ambient').cause).toBe('SOURCE_NOT_ESTABLISHED');
});

describe('independent battery ceilings and reference ratings', () => {
  it('compares an absolute charging maximum without claiming continuous permission', () => {
    const maximum = fact('charge_current', 50, 'A', {
      basis: 'absolute',
      mode: 'charge',
      direction: 'input',
    });
    const compare = (
      facts: SourceGroundedFact[],
      current_a: number,
      legacy = false,
      overrides: Partial<FunctionalEngineeringUse> = {},
    ) => {
      const battery = record('battery', facts);
      return evaluateFunctionalEngineering(
        currentFunctionalRatingContext(
          {
            version: 'functional-engineering.v2',
            uses: [
              use(battery, {
                direction: 'reverse',
                mode: 'charge',
                current_a,
                rating_basis: 'continuous',
                ...overrides,
              }),
            ],
          },
          legacy ? 'functional-rating-duty.v1' : true,
        ),
        [{ id: 'device', component_id: battery.id }],
        [battery],
      );
    };
    for (const current of [49, 50]) {
      const result = compare([maximum], current);
      expect(check(result, 'charge_current_ceiling')?.truth).toBe('YES');
      expect(check(result, 'current')?.truth).toBe('UNKNOWN');
      expect(check(result, 'temperature')?.truth).toBe('UNKNOWN');
      expect(check(result, 'bms_installation')?.truth).toBe('UNKNOWN');
    }
    expect(check(compare([maximum], 51), 'charge_current_ceiling')?.truth).toBe('NO');
    expect(check(compare([maximum], 51), 'current')?.truth).toBe('NO');
    expect(check(compare([maximum], 50, true), 'current')?.truth).toBe('YES');
    const textDuty: FunctionalEngineeringUse['conditions'] = [
      { key: 'duty', unit: 'text', value: 'continuous' },
    ];
    expect(
      compare([maximum], 50, false, { rating_basis: undefined, conditions: textDuty }),
    ).toEqual(compare([maximum], 50));
    expect(() =>
      compare([maximum], 50, false, { conditions: [{ ...textDuty[0]!, value: 'peak' }] }),
    ).toThrow(/conflicts with the explicit functional input: duty/);
    const continuous = fact('charge_current', 49, 'A', {
      basis: 'continuous',
      mode: 'charge',
      direction: 'input',
    });
    expect(check(compare([maximum, continuous], 49), 'current')?.truth).toBe('YES');
    expect(check(compare([maximum, continuous], 50), 'current')?.truth).toBe('NO');
    const unknown = {
      ...maximum,
      unresolved_conditions: ['The thermal conditions for this maximum are unresolved.'],
    };
    expect(check(compare([unknown], 49), 'charge_current_ceiling')?.truth).toBe('UNKNOWN');
    expect(check(compare([], 51), 'charge_current_ceiling')).toBeUndefined();
    expect(check(compare([], 51), 'current')?.truth).toBe('UNKNOWN');
  });

  it.each(['discharge', 'charge'] as const)(
    'qualifies %s in the requested duty and rejects an independent exceedance',
    (mode) => {
      const direction = mode === 'charge' ? 'input' : 'output';
      const rating = fact(mode + '_current', 92, 'A', {
        basis: 'continuous',
        mode,
        direction,
        conditions: [{ key: 'measurement_point', unit: 'text', value: 'battery_cell' }],
      });
      const ceiling = fact('continuous_' + mode + '_current_ceiling', 100, 'A', {
        basis: 'absolute',
        mode,
        direction,
      });
      const battery = record('battery', [rating, ceiling]);
      const requested = {
        mode,
        direction: mode === 'charge' ? 'reverse' : 'forward',
        rating_basis: 'continuous',
      } as const;
      expect(check(run(battery, { ...requested, current_a: 101 }), 'current')).toMatchObject({
        truth: 'NO',
        inputs: { actual: 101, outer_ceiling: 100, applicable_rating: null },
      });
      expect(check(run(battery, { ...requested, current_a: 100 }), 'current')?.truth).toBe(
        'UNKNOWN',
      );
      const qualified = run(battery, {
        ...requested,
        current_a: 92,
        temperature_point: 'battery_cell',
      });
      const predicate = check(qualified, 'current')!;
      expect(predicate.truth).toBe('YES');
      expect(functionalCheckStatus(predicate, qualified.version)).toBe('unresolved');
      expect(
        check(
          run(battery, { ...requested, current_a: 93, temperature_point: 'battery_cell' }),
          'current',
        )?.truth,
      ).toBe('NO');
      expect(
        check(run(battery, { ...requested, rating_basis: 'peak', current_a: 101 }), 'current')
          ?.truth,
      ).toBe('UNKNOWN');
      expect(
        check(run(battery, { ...requested, mode: undefined, current_a: 101 }), 'current')?.truth,
      ).toBe('UNKNOWN');

      const held = {
        ...rating,
        unresolved_conditions: [
          'The available current at the requested temperature is unresolved.',
        ],
      };
      for (const claims of [
        [{ ...ceiling, disposition: 'evidence_ambiguity' as const }],
        [
          {
            ...ceiling,
            unresolved_conditions: ['The published ceiling may belong to a different model.'],
          },
        ],
        [ceiling, fact(ceiling.quantity, 120, 'A', { basis: 'absolute', mode, direction })],
        [fact(ceiling.quantity, 100, 'A', { basis: 'absolute', mode: 'storage', direction })],
      ]) {
        const unestablished = record('battery', [held, ...claims]);
        expect(
          check(run(unestablished, { ...requested, current_a: 101 }), 'current'),
        ).toMatchObject({ truth: 'UNKNOWN', inputs: { source: null } });
      }
      const foreign = structuredClone(battery);
      foreign.engineering_profile!.source_specification!.sources[0]!.model = 'Other model';
      expect(() => prepareFunctionalProduct(foreign)).toThrow(/Foreign source identity/);
    },
  );

  it('compares independent series and parallel counts in their own arrangement', () => {
    const battery = record('battery', [
      fact('series_count_ceiling', 2, 'count', {
        basis: 'absolute',
        mode: 'series_bank',
        direction: 'none',
        electrical_domain: 'none',
      }),
      fact('parallel_count_ceiling', 4, 'count', {
        basis: 'absolute',
        mode: 'parallel_bank',
        direction: 'none',
        electrical_domain: 'none',
      }),
    ]);
    expect(check(run(battery, { series_count: 3, parallel_count: 1 }), 'series')).toMatchObject({
      truth: 'NO',
      inputs: { outer_ceiling: 2 },
    });
    expect(check(run(battery, { series_count: 1, parallel_count: 5 }), 'parallel')).toMatchObject({
      truth: 'NO',
      inputs: { outer_ceiling: 4 },
    });
    expect(check(run(battery, { series_count: 2, parallel_count: 1 }), 'series')?.truth).toBe(
      'UNKNOWN',
    );
    expect(check(run(battery, { series_count: 3, parallel_count: 2 }), 'series')?.truth).toBe(
      'UNKNOWN',
    );
    expect(check(run(battery, { series_count: 3 }), 'series')?.truth).toBe('UNKNOWN');
  });

  describe('single-unit discharge capacity measurements', () => {
    const protocol = [
      { key: 'capacity_test_hours', unit: 'h', value: 10 },
      { key: 'capacity_test_temperature_c', unit: 'degC', value: 24 },
      { key: 'capacity_test_voltage_above_v_per_cell', unit: 'V/cell', value: 1.9 },
      { key: 'capacity_test_method', unit: 'text', value: 'constant_rate' },
      { key: 'capacity_test_performance', unit: 'text', value: 'peak' },
    ];
    const minimum = { key: 'minimum_tested_capacity_ah', unit: 'Ah', value: 80 };
    const tested = (value = 80, extra: Partial<SourceGroundedFact> = {}) =>
      fact('tested_capacity', value, 'Ah', {
        basis: 'measurement',
        direction: 'output',
        mode: 'discharge',
        conditions: protocol,
        ...extra,
      });
    const current = fact('discharge_current', 10, 'A', {
      basis: 'continuous',
      direction: 'output',
      mode: 'discharge',
    });
    const source = (...facts: SourceGroundedFact[]) =>
      record('battery', [current, ...facts], 'reviewed-source-assertions.v1');
    const compare = (r: ComponentLibraryRecord, patch: Partial<FunctionalEngineeringUse> = {}) =>
      evaluateFunctionalEngineering(
        currentFunctionalRatingContext({
          version: 'functional-engineering.v2',
          uses: [
            use(r, {
              mode: 'discharge',
              direction: 'forward',
              rating_basis: 'continuous',
              current_a: 8,
              conditions: [minimum, ...protocol],
              ...patch,
            }),
          ],
        }),
        [{ id: 'device', component_id: r.id }],
        [r],
      );
    it('requires a separately verified record and answers only the explicit test requirement', () => {
      const provisional = source(tested());
      const unverified = compare(provisional);
      const row = check(unverified, 'tested_capacity')!;
      expect(row.truth).toBe('YES');
      expect(functionalCheckStatus(row, unverified.version)).toBe('unresolved');
      const battery = verifySyntheticRecord({
        ...provisional,
        verification_status: 'verified' as const,
      });
      expect(battery.battery).toEqual({});
      expect(battery.engineering_profile!.property_bindings).toContainEqual({
        property_id: 'battery.tested_capacity_ah',
        fact_id: 'fixture.battery.tested_capacity.1',
      });
      for (const value of [79, 80, 81]) {
        const result = compare(battery, {
          conditions: [{ ...minimum, value }, ...protocol],
          series_count: 1,
          parallel_count: 1,
        });
        const test = check(result, 'tested_capacity')!;
        expect(functionalCheckStatus(test, result.version)).toBe(
          value > 80 ? 'blocked' : 'satisfied',
        );
        expect(test.fact_ids).toEqual(['fixture.battery.tested_capacity.1']);
        expect(check(result, 'current')?.truth).toBe('YES');
        expect(check(result, 'temperature')?.truth).toBe('UNKNOWN');
        expect(check(result, 'bms_installation')?.truth).toBe('UNKNOWN');
        expect(result.calculations.some((c) => /bank_energy|nameplate/.test(c.id))).toBe(false);
      }
      expect(check(compare(battery, { conditions: protocol }), 'tested_capacity')).toBeUndefined();
      const withdrawn = compare(source());
      expect(check(withdrawn, 'tested_capacity')).toMatchObject({
        truth: 'UNKNOWN',
        cause: 'SOURCE_NOT_ESTABLISHED',
        fact_ids: [],
      });
      expect(check(withdrawn, 'current')).toEqual(check(unverified, 'current'));
      const noBinding = source(tested());
      noBinding.engineering_profile!.property_bindings = [];
      expect(check(compare(noBinding), 'tested_capacity')?.truth).toBe('UNKNOWN');
    });

    it('requires both complete protocols without borrowing duty, test points or authority', () => {
      const checkTest = (
        r: ComponentLibraryRecord,
        patch: Partial<FunctionalEngineeringUse> = {},
      ) => check(compare(r, patch), 'tested_capacity')!;
      const battery = source(tested());
      for (const row of protocol) {
        const without = protocol.filter((c) => c.key !== row.key);
        const missing = checkTest(battery, {
          conditions: [minimum, ...without],
          temperature_c: 24,
        });
        expect(missing.truth).toBe('UNKNOWN');
        expect(missing.reason).toContain(row.key);
        const missingPublication = checkTest(source(tested(80, { conditions: without })));
        expect(missingPublication.truth).toBe('UNKNOWN');
        expect(missingPublication.reason).toContain(row.key);
        const changed = {
          ...row,
          value: typeof row.value === 'number' ? row.value + 1 : 'unknown',
        };
        expect(checkTest(battery, { conditions: [minimum, ...without, changed] }).truth).toBe(
          'UNKNOWN',
        );
      }
      for (const patch of [
        { mode: 'charge' },
        { direction: 'reverse' as const },
        { conditions: [{ ...minimum, unit: 'A' }, ...protocol] },
        {
          conditions: [
            minimum,
            ...protocol.slice(0, 2),
            { ...protocol[2]!, unit: 'V' },
            ...protocol.slice(3),
          ],
        },
      ])
        expect(checkTest(battery, patch).truth).toBe('UNKNOWN');
      for (const extra of [
        { direction: 'input' },
        { mode: 'charge' },
        { basis: 'nominal' },
        { engineering_use: 'source_support_only' },
        { disposition: 'retained_source_fact' },
        { unresolved_conditions: ['Edition unresolved'] },
        { conditions: [...protocol, { key: 'quantity_limit', value: 1, unit: 'count' }] },
      ] satisfies Partial<SourceGroundedFact>[])
        expect(checkTest(source(tested(80, extra))).truth).toBe('UNKNOWN');
      const otherRate = tested(60, {
        conditions: [{ ...protocol[0]!, value: 5 }, ...protocol.slice(1)],
      });
      expect(checkTest(source(otherRate, tested()))).toMatchObject({
        truth: 'YES',
        fact_ids: ['fixture.battery.tested_capacity.2'],
      });
      expect(checkTest(source(otherRate)).truth).toBe('UNKNOWN');
      expect(checkTest(source(tested(), tested(75))).truth).toBe('UNKNOWN');
    });
  });

  it('uses admitted-shape reference capacity and energy through the native calculation without setting scalar ratings', () => {
    const conditions = [
      { key: 'reference_temperature_c', value: 25, unit: 'degC' },
      { key: 'reference_discharge_rate_max', value: 1, unit: 'C-rate' },
    ];
    const battery = record('battery', [
      fact('nominal_voltage', 10, 'V', { basis: 'nominal', direction: 'none' }),
      fact('capacity', 20, 'Ah', { basis: 'nominal', direction: 'none', conditions }),
      fact('energy', 200, 'Wh', {
        basis: 'nominal',
        direction: 'none',
        conditions: [...conditions].reverse(),
      }),
    ]);
    expect(battery.battery).toEqual({});
    const useConditions = [
      { key: 'nameplate_reference_temperature_c', value: 25, unit: 'degC' },
      { key: 'nameplate_reference_discharge_rate', value: 0.5, unit: 'C-rate' },
    ];
    const supported = run(battery, { conditions: useConditions });
    expect(check(supported, 'nameplate_reference')).toMatchObject({
      truth: 'YES',
      authority: { kind: 'provisional_source' },
    });
    expect(supported.calculations).toContainEqual(
      expect.objectContaining({ id: 'use.reference_nameplate_energy', value: 200 }),
    );
    for (const requested of [
      useConditions.slice(1),
      [useConditions[0]!, { ...useConditions[1]!, value: 1.01 }],
    ]) {
      const unresolved = run(battery, { conditions: requested });
      expect(check(unresolved, 'nameplate_reference')?.truth).toBe('UNKNOWN');
      expect(unresolved.calculations.some((c) => c.id === 'use.reference_nameplate_energy')).toBe(
        false,
      );
    }
  });
});
function pvFixture(series: number, parallel: number, limit = 20) {
  const reference = [
    { key: 'module_temperature_c', value: 25, unit: 'degC' },
    { key: 'irradiance_w_m2', value: 1000, unit: 'W/m2' },
    { key: 'spectrum', value: 'fixture.reference', unit: 'text' },
  ];
  const solar = record('solar', [
    ...[
      ['pv_voc', 24, 'V'],
      ['pv_vmp', 20, 'V'],
      ['pv_isc', 6, 'A'],
      ['pv_imp', 5, 'A'],
      ['pv_pmax', 100, 'W'],
    ].map(([q, v, u]) =>
      fact(q as string, v as number, u as string, {
        basis: 'nominal',
        direction: 'output',
        conditions: reference,
      }),
    ),
    fact('reference_module_temperature', 25, 'degC', {
      basis: 'descriptive',
      direction: 'none',
      electrical_domain: 'none',
    }),
    fact('reference_irradiance', 1000, 'W/m2', {
      basis: 'descriptive',
      direction: 'none',
      electrical_domain: 'none',
    }),
    fact('reference_spectrum', 'fixture.reference', 'text', {
      basis: 'descriptive',
      direction: 'none',
      electrical_domain: 'none',
    }),
  ]);
  const profile = solar.engineering_profile!,
    fs = profile.source_specification!.facts;
  profile.evidence = fs.map((f) => ({
    id: f.id,
    source_url: 'https://example.com/project-fixture',
    publisher: 'Project fixture',
    model: 'solar',
    manufacturer_revision: null,
    retrieved_at: '2026-10-18T00:00:00Z',
    locator: 'Synthetic source row',
    source_digest: null,
    statement: 'Project-authored synthetic source fixture',
    conditions: [],
    origin: 'synthetic',
    rights: 'project_authored',
  }));
  const value = (quantity: string) => {
    const f = fs.find((f) => f.quantity === quantity)!;
    return { value: f.normalized.value as number, evidence_ids: [f.id] };
  };
  profile.pv = {
    voc_v: { ...value('pv_voc'), unit: 'V' },
    vmp_v: { ...value('pv_vmp'), unit: 'V' },
    isc_a: { ...value('pv_isc'), unit: 'A' },
    imp_a: { ...value('pv_imp'), unit: 'A' },
    pmax_w: { ...value('pv_pmax'), unit: 'W' },
    reference_cell_c: { ...value('reference_module_temperature'), unit: 'degC' },
    irradiance_w_m2: { ...value('reference_irradiance'), unit: 'W/m2' },
    spectrum: {
      value: 'fixture.reference',
      evidence_ids: [fs.find((f) => f.quantity === 'reference_spectrum')!.id],
    },
  };
  const controller = record('mppt', [
    fact('max_input_voc', 60, 'V', { basis: 'absolute' }),
    fact('max_input_isc', limit, 'A', { basis: 'absolute' }),
  ]);
  controller.engineering_profile!.trackers = [
    {
      id: 'tracker',
      grouping_status: 'source_supported',
      terminal_ids: ['function.input'],
      input_sharing: 'permitted',
      evidence_ids: [controller.engineering_profile!.source_specification!.facts[0]!.id],
    },
  ];
  const strings = Array.from({ length: parallel }, (_, i) => ({
    id: 's' + i,
    module_instance_ids: Array.from({ length: series }, (_, j) => 'm' + i + '.' + j),
    tracker_id: 'tracker',
    terminal_id: 'function.input',
  }));
  const context: FunctionalEngineeringContext = {
    version: 'functional-engineering.v2',
    uses: [use(controller)],
    arrays: [
      {
        id: 'array',
        controller_use_id: 'use',
        strings,
        cell_temperature_c: 25,
        irradiance_w_m2: 1000,
        spectrum: 'fixture.reference',
        current_upper_factors: {
          isc: 1,
          imp: 1,
          rationale: 'Exact controlled reference case, not a standards multiplier',
        },
      },
    ],
  };
  const instances = [
    { id: 'device', component_id: controller.id },
    ...strings.flatMap((s) => s.module_instance_ids.map((id) => ({ id, component_id: solar.id }))),
  ];
  return { context, instances, catalog: [solar, controller], solar };
}

it.each([
  ['voc_v', 'voc'],
  ['isc_a', 'isc'],
  ['vmp_v', 'vmp'],
  ['imp_a', 'imp'],
  ['pmax_w', 'pmax'],
] as const)(
  'keeps independently sourced single-module measurements after withdrawal of %s',
  (key, removed) => {
    const fixture = pvFixture(1, 1);
    const profile = fixture.solar.engineering_profile!;
    delete profile.pv![key];
    const result = evaluateFunctionalEngineering(
      currentFunctionalRatingContext(fixture.context),
      fixture.instances,
      fixture.catalog,
    );
    const expected = { voc: 24, isc: 6, vmp: 20, imp: 5, pmax: 100 };
    for (const [name, value] of Object.entries(expected)) {
      const point = result.calculations.find((c) => c.id === 'array.s0.' + name);
      if (name === removed) expect(point).toBeUndefined();
      else {
        expect(point?.value).toBe(value);
        const sourceId = (quantity: string) =>
          profile.source_specification!.facts.find((f) => f.quantity === 'pv_' + quantity)!.id;
        expect(point?.fact_ids).toContain(sourceId(name));
        expect(point?.fact_ids).not.toContain(sourceId(removed));
      }
    }
    expect(result.checks.find((c) => c.id.endsWith('.absolute_voc'))?.truth).toBe(
      removed === 'voc' ? 'UNKNOWN' : 'YES',
    );
    for (const id of ['array.tracker.grouping', 'array.whole_input_isc', 'array.power_budget'])
      expect(result.checks.find((c) => c.id === id)?.truth).toBe('UNKNOWN');
  },
);

it('requires every series member and a common MPP current for independent series power', () => {
  const fixture = pvFixture(2, 1);
  const pv = fixture.solar.engineering_profile!.pv!;
  delete pv.voc_v;
  const run = () =>
    evaluateFunctionalEngineering(
      currentFunctionalRatingContext(fixture.context),
      fixture.instances,
      fixture.catalog,
    ).calculations;
  expect(run().find((c) => c.id === 'array.s0.pmax')?.value).toBe(200);
  delete pv.imp_a;
  expect(run().some((c) => c.id === 'array.s0.pmax' || c.id === 'array.s0.vmp')).toBe(false);
  expect(run().find((c) => c.id === 'array.s0.isc')?.value).toBe(6);
  fixture.context.arrays![0]!.spectrum = 'unpublished';
  expect(run().some((c) => c.id.startsWith('array.s0.'))).toBe(false);
});

it('never resolves a same-point conflict by ignoring a held value or using it to clear an adverse Voc', () => {
  function check(n: number, temperature: number, competing: number) {
    const f = pvFixture(n, 1);
    const facts = f.solar.engineering_profile!.source_specification!.facts;
    const original = facts.find((x) => x.quantity === 'pv_voc')!;
    const held = structuredClone(original);
    held.id = 'fixture.held.voltage';
    held.engineering_use = 'source_support_only';
    held.normalized.value = competing;
    held.original.value = String(competing);
    held.conditions.find((c) => c.key === 'module_temperature_c')!.value = temperature;
    facts.push(held);
    const r = evaluateFunctionalEngineering(
      currentFunctionalRatingContext(f.context),
      f.instances,
      f.catalog,
    );
    return r.checks.find((c) => c.id.endsWith('.absolute_voc'))!;
  }
  const unresolved = check(2, 25, 34);
  expect(unresolved.truth).toBe('UNKNOWN');
  expect(unresolved.fact_ids).toContain('fixture.held.voltage');
  expect(unresolved.reason).toContain('conflicting source');
  expect(check(2, 10, 34).truth).toBe('YES');
  expect(check(3, 25, 15).truth).toBe('NO');
});

it('applies the same authored reference witnesses to the profile envelope and the functional array', () => {
  const fixture = pvFixture(1, 1);
  const profile = fixture.solar.engineering_profile!;
  const envelope = envelopeFixture();
  envelope.profiles[0] = profile;
  envelope.pv!.strings[0]!.module_id = profile.component_id;
  envelope.pv!.spectrum = profile.pv!.spectrum!.value;
  const current = (code: string) =>
    evaluateEngineeringEnvelope(envelope).checks.find((x) => x.code === code)!;
  expect(current('pv_short_circuit_current').status).toBe('ELIGIBLE');
  expect(current('pv_operating_current').status).toBe('ELIGIBLE');
  const facts = profile.source_specification!.facts;
  const isc = facts.find((f) => f.quantity === 'pv_isc')!;
  // Fixture readings initially share an immutable test point.
  isc.conditions = structuredClone(isc.conditions);
  const temperature = isc.conditions.find((c) => c.key === 'module_temperature_c')!;
  temperature.value = 30;
  expect(current('pv_short_circuit_current').status).toBe('UNRESOLVED');
  expect(current('pv_operating_current').status).toBe('ELIGIBLE');
  temperature.value = 25;
  const competing = structuredClone(isc);
  competing.id = 'fixture.held.isc';
  competing.engineering_use = 'source_support_only';
  competing.original.value = '7';
  competing.normalized.value = 7;
  facts.push(competing);
  profile.evidence.push({ ...profile.evidence[0]!, id: competing.id });
  expect(current('pv_short_circuit_current').status).toBe('UNRESOLVED');
  expect(current('pv_operating_current').status).toBe('ELIGIBLE');
  envelope.profiles[1]!.trackers![0]!.max_isc_a!.value = 4;
  expect(current('pv_short_circuit_current').status).toBe('BLOCKED');
});

it('preserves a solar charging role without claiming MPPT or an undocumented PV terminal', () => {
  const solar = record('solarcontroller', [fact('max_input_voc', 60, 'V', { basis: 'absolute' })]);
  expect(solar.engineering_profile?.functional_model?.functions[0]?.kind).toBe('charge_controller');
  expect(solar.power_paths).toEqual([]);
  const result = run(solar);
  const input = result.checks.find((c) => c.id === 'use.pv_array');
  expect(input?.truth).toBe('UNKNOWN');
  expect(input?.reason).toContain('explicit PV input terminal');
  expect(input?.reason).not.toContain('MPPT');
});

it('keeps a published exclusive PV startup threshold distinct from the running minimum', () => {
  const { context, instances, catalog } = pvFixture(2, 1);
  const facts = catalog[1]!.engineering_profile!.source_specification!.facts;
  facts.push(
    fact('startup_delta_v', 4, 'V', { mode: 'startup' }),
    fact('startup_delta_exclusive_v', 5, 'V', { mode: 'startup' }),
    fact('running_delta_v', 1, 'V', { mode: 'running' }),
  );
  const array = context.arrays![0]!;
  context.uses[0]!.output_voltage_v = 24;
  const decide = (mode: 'start' | 'run', voltage?: number) => {
    array.operating_mode = mode;
    array.operating_input_voltage_v = voltage;
    return evaluateFunctionalEngineering(context, instances, catalog).checks.find(
      ({ id }) => id === 'array.tracker.headroom',
    );
  };
  expect(decide('start', 29)).toMatchObject({
    truth: 'NO',
    fact_ids: ['fixture.startup_delta_exclusive_v'],
  });
  expect(decide('start', 29.1)?.truth).toBe('YES');
  expect(decide('run', 25)).toMatchObject({ truth: 'YES', fact_ids: ['fixture.running_delta_v'] });
  expect(decide('start')?.truth).toBe('UNKNOWN');
  facts
    .find((f) => f.quantity === 'startup_delta_exclusive_v')!
    .unresolved_conditions.push('Applicability held');
  expect(decide('start', 30)?.truth).toBe('UNKNOWN');
});

describe('source-owned functional engineering, authority and composition', () => {
  it.each(['dccharger', 'mppt'])(
    'checks the configured charge setpoint independently of delivered current for %s',
    (kind) => {
      const charger = record(kind, [
        fact(
          'current_setting_range',
          { min: 1, max: 50 },
          'A',
          kind === 'mppt'
            ? { direction: 'output' }
            : { direction: 'none', electrical_domain: 'none' },
        ),
      ]);
      const settings = {
        chemistry: 'synthetic',
        max_voltage_v: 14,
        max_current_a: 51,
        equalization: false,
        temperature_compensation: false,
      };
      const above = run(charger, { charger_settings: settings, current_a: 2 });
      expect(check(above, 'charge_current_setpoint')?.truth).toBe('NO');
      expect(check(above, 'current')?.truth).toBe('UNKNOWN');
      expect(
        check(
          run(charger, { charger_settings: { ...settings, max_current_a: 50 } }),
          'charge_current_setpoint',
        )?.truth,
      ).toBe('YES');
      expect(check(run(charger), 'charge_current_setpoint')?.truth).toBe('UNKNOWN');
      delete charger.engineering_profile!.property_bindings;
      expect(
        check(run(charger, { charger_settings: settings }), 'charge_current_setpoint'),
      ).toBeUndefined();
    },
  );
  it('does not calculate zero input power from unsupported idle draw and a loaded efficiency assumption', () => {
    const result = run(converter(), {
      input_voltage_v: 24,
      output_power_w: 0,
      efficiency_assumption: { fraction: 0.85, rationale: 'Synthetic loaded efficiency' },
    });
    expect(result.calculations.some((c) => c.id.endsWith('.input_power'))).toBe(false);
    expect(check(result, 'idle_input_budget')?.truth).toBe('UNKNOWN');
  });
  it('rejects competing PV operating voltages across the array and its controller use', () => {
    const f = pvFixture(2, 1);
    f.context.uses[0]!.input_voltage_v = 40;
    f.context.arrays![0]!.operating_input_voltage_v = 41;
    expect(() => evaluateFunctionalEngineering(f.context, f.instances, f.catalog)).toThrow(
      'Conflicting array/controller',
    );
  });
  it('uses real output power for both regulated charge and inverter DC-input budgets', () => {
    for (const kind of ['dccharger', 'multifunction']) {
      const r = record(kind, []),
        result = run(r, {
          mode: kind === 'multifunction' ? 'inversion' : 'charge',
          input_voltage_v: 24,
          output_power_w: 60,
          apparent_power_va: 75,
          power_factor: 0.8,
          efficiency_assumption: {
            fraction: 0.8,
            rationale: 'Synthetic effective operating-point assumption',
          },
        });
      expect(result.calculations.find((c) => c.id.endsWith('.input_power'))!.value).toBe(75);
      expect(result.calculations.find((c) => c.id.endsWith('.input_current'))!.value).toBe(3.125);
    }
  });
  it('checks reverse sensed-current magnitude separately from a signed measurement interval', () => {
    const monitor = record('monitor', [
      fact('shunt_measurement_max', 500, 'A', { basis: 'measurement' }),
      fact('measurement_current_range', { min: -20, max: 50 }, 'A', { basis: 'measurement' }),
    ]);
    const negative = run(monitor, { measured_current_a: -600 });
    expect(check(negative, 'measurement_limit')?.truth).toBe('NO');
    const withinMagnitude = run(monitor, { measured_current_a: -100 });
    expect(check(withinMagnitude, 'measurement_limit')?.truth).toBe('YES');
    expect(check(withinMagnitude, 'measurement_range')?.truth).toBe('NO');
  });
  it('applies a functional monitor accuracy to the published measurement scope', () => {
    const monitor = record('monitor', [
      fact('current_accuracy_percent', 0.5, '%', { basis: 'measurement' }),
    ]);
    const profile = monitor.engineering_profile!;
    const ids = [profile.source_specification!.facts[0]!.id];
    profile.instrumentation = {
      version: 'instrumentation.v1',
      accuracy: [
        {
          quantity: 'current',
          electrical_domain: 'dc',
          basis: 'reading',
          percent: 0.5,
          evidence_ids: ids,
          domain_evidence_ids: ids,
          range: { min: -25, max: 100 },
        },
      ],
    };
    const reading = (
      record: ComponentLibraryRecord,
      patch: Partial<FunctionalEngineeringUse> = {},
    ) => {
      const request = currentFunctionalRatingContext({
        version: 'functional-engineering.v2',
        uses: [
          use(record, {
            measured_current_a: -20,
            required_accuracy_percent: 0.6,
            accuracy_basis: 'reading',
            ...patch,
          }),
        ],
      });
      return check(
        evaluateFunctionalEngineering(
          request,
          [{ id: 'device', component_id: record.id }],
          [record],
        ),
        'accuracy',
      )!;
    };
    const verified = verifySyntheticRecord({ ...monitor, verification_status: 'verified' });
    expect(reading(verified)).toMatchObject({
      truth: 'YES',
      authority: { kind: 'admitted_source' },
    });
    expect(reading(verified, { required_accuracy_percent: 0.4 }).truth).toBe('NO');
    expect(reading(verified, { measured_current_a: -26 }).truth).toBe('UNKNOWN');
    expect(reading(verified, { measured_current_a: undefined }).truth).toBe('UNKNOWN');
    expect(reading(monitor).authority?.kind).toBe('provisional_source');
    profile.instrumentation.accuracy![0]!.temperature_c = { min: 0, max: 40 };
    const scoped = verifySyntheticRecord({ ...monitor, verification_status: 'verified' });
    expect(reading(scoped).truth).toBe('UNKNOWN');
    expect(reading(scoped, { temperature_c: 20, temperature_point: 'ambient' }).truth).toBe('YES');
  });
  it('separates relay minimum trigger delay from peak duration and does not invent latched history', () => {
    const relay = record('switch', [
      fact('control_nominal_voltage', 12, 'V', { basis: 'nominal', direction: 'none' }),
      fact('control_operating_voltage_range', { min: 9, max: 16 }, 'V'),
      fact('switching_modes', 'Manual override suspends automatic operation', 'text', {
        basis: 'descriptive',
        direction: 'none',
        electrical_domain: 'none',
      }),
      fact('combine_voltage', 13.5, 'V', {
        basis: 'protection',
        direction: 'none',
        electrical_domain: 'none',
        conditions: [{ key: 'duration_s', value: 30, unit: 's' }],
      }),
      fact('lockout_voltage_high', 16.2, 'V', {
        basis: 'protection',
        direction: 'none',
        electrical_domain: 'none',
      }),
    ]);
    const base = {
      switch_closed: true,
      automatic_switch: {
        control_voltage_v: 12,
        sensed_voltage_v: 13.6,
        steady_duration_s: 30,
        control_mode: 'automatic' as const,
      },
    };
    expect(run(relay, base).checks.find((c) => c.id.endsWith('.automatic_state'))!.truth).toBe(
      'YES',
    );
    expect(
      run(relay, {
        ...base,
        automatic_switch: { ...base.automatic_switch, steady_duration_s: 29 },
      }).checks.find((c) => c.id.endsWith('.automatic_state'))!.truth,
    ).toBe('UNKNOWN');
    expect(
      run(relay, {
        ...base,
        automatic_switch: { ...base.automatic_switch, sensed_voltage_v: 17 },
      }).checks.find((c) => c.id.endsWith('.automatic_state'))!.truth,
    ).toBe('NO');
    expect(
      run(relay, {
        ...base,
        automatic_switch: { ...base.automatic_switch, control_voltage_v: 24 },
      }).checks.find((c) => c.id.endsWith('.control_voltage'))!.truth,
    ).toBe('UNKNOWN');
    expect(
      run(relay, {
        ...base,
        automatic_switch: { ...base.automatic_switch, control_voltage_v: 24 },
      }).checks.find((c) => c.id.endsWith('.control_operating_voltage'))!.truth,
    ).toBe('NO');
  });
  it('keeps internal BMS temperature distinct from ambient and checks strict recovery prerequisites', () => {
    const battery = record('battery', [
      fact('bms_temperature_discharge_cutoff', 60, 'degC', {
        basis: 'protection',
        direction: 'none',
        electrical_domain: 'none',
        conditions: [{ key: 'measurement_point', value: 'battery_internal', unit: 'text' }],
      }),
      fact('bms_reconnect_voltage', 10, 'V', {
        basis: 'protection',
        direction: 'none',
        electrical_domain: 'none',
        conditions: [{ key: 'trip_kind', value: 'low_voltage', unit: 'text' }],
      }),
    ]);
    const base = {
      mode: 'discharge',
      temperature_c: 61,
      temperature_point: 'battery_internal' as const,
      bms_state: {
        charge_enabled: true,
        discharge_enabled: true,
        recovery_requested: true,
        previous_trip: 'low_voltage' as const,
        recovery_voltage_v: 11,
      },
    };
    const r = run(battery, base);
    expect(r.checks.find((c) => c.id.endsWith('.bms_temperature'))!.truth).toBe('NO');
    expect(r.checks.find((c) => c.id.endsWith('.bms_restore'))!.truth).toBe('YES');
    expect(
      run(battery, { ...base, temperature_point: 'ambient' }).checks.find((c) =>
        c.id.endsWith('.bms_temperature'),
      )!.truth,
    ).toBe('UNKNOWN');
    expect(
      run(battery, {
        ...base,
        bms_state: { ...base.bms_state, recovery_voltage_v: 10 },
      }).checks.find((c) => c.id.endsWith('.bms_restore'))!.truth,
    ).toBe('NO');
    expect(
      run(battery, {
        ...base,
        bms_state: { ...base.bms_state, previous_trip: 'short_circuit' },
      }).checks.find((c) => c.id.endsWith('.bms_restore'))!.truth,
    ).toBe('UNKNOWN');
  });
  it('prepares typed interfaces and paths without mutating source or acquiring authority', () => {
    const c = converter();
    expect(engineeringProfileErrors(c.engineering_profile)).toEqual([]);
    expect(validateComponentLibraryRecord(c).ok).toBe(true);
    expect(c.verification_status).toBe('unverified');
    expect(c.power_paths).toHaveLength(1);
    expect(c.ports?.[0]?.voltage_v).toEqual({ min: 16.8, max: 33.6 });
    expect(() => prepareFunctionalProduct({ ...c, verification_status: 'verified' })).toThrow(
      'unreviewed',
    );
  });
  it('calculates output-load input budget with the explicit efficiency assumption', () => {
    const r = run(converter(), {
      input_voltage_v: 24,
      output_voltage_v: 12,
      output_power_w: 60,
      current_a: 5,
      direction: 'forward',
      efficiency_assumption: {
        fraction: 0.8,
        rationale: 'Project conservative scenario, not manufacturer efficiency',
      },
    });
    expect(check(r, 'input_voltage')?.truth).toBe('YES');
    expect(check(r, 'real_power')?.truth).toBe('YES');
    expect(r.calculations.map((c) => [c.unit, c.value])).toEqual([
      ['W', 75],
      ['A', 3.125],
    ]);
    expect(r.diagnostic_status).toBe('UNRESOLVED');
    expect(r.authority).toBe('PROVISIONAL_DIAGNOSTIC_ONLY');
  });
  it('known reverse direction NO survives missing ratings and installation UNKNOWNs', () => {
    const r = run(converter(), { direction: 'reverse' });
    expect(check(r, 'direction')?.truth).toBe('NO');
    expect(r.diagnostic_status).toBe('BLOCKED');
    expect(r.checks.some((c) => c.truth === 'UNKNOWN')).toBe(true);
  });
  it('an unknown reverse path is not a physical negative', () => {
    const c = converter();
    c.engineering_profile!.source_specification!.facts =
      c.engineering_profile!.source_specification!.facts.filter(
        (f) => f.quantity !== 'internal_power_direction',
      );
    expect(check(run(c, { direction: 'reverse' }), 'direction')?.truth).toBe('UNKNOWN');
  });
  it('a forward input/output label alone does not prove reverse prohibition', () => {
    const c = converter(),
      f = c.engineering_profile!.source_specification!.facts.find(
        (f) => f.quantity === 'internal_power_direction',
      )!;
    f.normalized.value = 'DC input to DC output';
    f.original.value = 'DC input to DC output';
    expect(check(run(c, { direction: 'reverse' }), 'direction')?.truth).toBe('UNKNOWN');
  });
  it('evaluates a source-owned peak duty model without reclassifying it as continuous', () => {
    let c = record('converter', [
      fact('input_voltage_range', { min: 16.8, max: 33.6 }, 'V'),
      fact('output_voltage_range', { min: 9, max: 14 }, 'V', { direction: 'output' }),
      fact('output_power', 120, 'W', { basis: 'continuous', direction: 'output' }),
      fact('output_current', 10, 'A', { basis: 'continuous', direction: 'output' }),
      fact('output_power', 180, 'W', {
        basis: 'peak',
        direction: 'output',
        conditions: [{ key: 'duration_s', value: 3, unit: 's' }],
        unresolved_conditions: [
          'Peak loading duty pattern and complete derating applicability unresolved',
        ],
      }),
      fact('output_current_peak', 15, 'A', {
        basis: 'peak',
        direction: 'output',
        conditions: [
          { key: 'duration_s', value: 3, unit: 's' },
          { key: 'load', value: 'rated', unit: 'text' },
        ],
        unresolved_conditions: ['Peak duty/recovery and thermal applicability must be proven'],
      }),
      fact('peak_loading_pattern', '3s at150%; preceding100s at100% or10s at40%', 'text', {
        basis: 'descriptive',
        direction: 'none',
        electrical_domain: 'none',
        unresolved_conditions: ['Duty model unsupported; no180W continuous rating'],
      }),
    ]);
    c = prepareFunctionalProduct(c, {
      version: 'functional-product-preparation.v2',
      peak_duties: [typedPeak(c)],
    });
    const operating: Partial<FunctionalEngineeringUse> = {
      mode: 'conversion',
      input_voltage_v: 24,
      output_voltage_v: 12,
      output_power_w: 180,
      current_a: 15,
      rating_basis: 'peak',
      duration_s: 3,
      duty_history: { duration_s: 10, fraction_of_continuous: 0.4 },
    };
    expect(engineeringProfileErrors(JSON.parse(JSON.stringify(c.engineering_profile)))).toEqual([]);
    let result = run(c, operating);
    expect(check(result, 'real_power')?.truth).toBe('YES');
    expect(check(result, 'current')?.truth).toBe('YES');
    expect(check(result, 'peak_recovery')?.truth).toBe('YES');
    result = run(c, { ...operating, duty_history: { duration_s: 9, fraction_of_continuous: 0.4 } });
    expect(check(result, 'peak_recovery')?.truth).toBe('NO');
    expect(result.diagnostic_status).toBe('BLOCKED');
    result = run(c, { ...operating, rating_basis: 'continuous' });
    expect(check(result, 'real_power')?.truth).toBe('NO');
    c.engineering_profile!.source_specification!.facts.find(
      (f) => f.quantity === 'output_current_peak',
    )!.unresolved_conditions.push('Wrong sibling model column');
    expect(() => run(c, operating)).toThrow('Invalid source-owned functional model');
    c.engineering_profile!.functional_model!.functions[0]!.peak_duty!.model = 'wrong sibling';
    expect(engineeringProfileErrors(c.engineering_profile).length).toBeGreaterThan(0);
  });
  it('retains strict source consumption bounds as bounds, never exact or zero idle power', () => {
    const c = record('monitor', [
      fact('input_voltage_range', { min: 6.5, max: 70 }, 'V'),
      fact('supply_current_less_than', 1, 'mA'),
    ]);
    const r = run(c, { input_voltage_v: 24 });
    expect(r.calculations.find((c) => c.id === 'use.supply_power_upper')).toMatchObject({
      value: 0.024,
      unit: 'W',
      relation: 'less_than',
    });
  });
  it('does not invent guaranteed efficiency from a typical/peak observation', () => {
    const r = run(converter(), { input_voltage_v: 24, output_power_w: 60 });
    expect(r.calculations).toEqual([]);
    expect(check(r, 'efficiency')?.truth).toBe('UNKNOWN');
  });
  it('retains material conditions, wrong model and invalid source bindings', () => {
    const c = converter(),
      f = c.engineering_profile!.source_specification!.facts.find(
        (f) => f.quantity === 'output_power',
      )!;
    f.conditions = [{ key: 'ambient_temperature_c', value: { min: -40, max: 50 }, unit: 'degC' }];
    expect(check(run(c, { output_power_w: 60 }), 'real_power')?.truth).toBe('UNKNOWN');
    expect(
      check(
        run(c, {
          output_power_w: 60,
          conditions: [{ key: 'ambient_temperature_c', value: 25, unit: 'degC' }],
        }),
        'real_power',
      )?.truth,
    ).toBe('YES');
    f.unresolved_conditions = ['Conflicting source edition'];
    expect(
      check(
        run(c, {
          output_power_w: 60,
          conditions: [{ key: 'ambient_temperature_c', value: 25, unit: 'degC' }],
        }),
        'real_power',
      )?.truth,
    ).toBe('UNKNOWN');
    c.engineering_profile!.source_specification!.product.model = 'Sibling';
    expect(engineeringProfileErrors(c.engineering_profile).length).toBeGreaterThan(0);
  });
  it('source-owned function evidence cannot be replaced with an unrelated fact', () => {
    const c = converter();
    c.engineering_profile!.functional_model!.functions[0]!.source_fact_ids = [
      'fixture.input_voltage_range',
    ];
    expect(engineeringProfileErrors(c.engineering_profile).length).toBeGreaterThan(0);
  });
  it('rejects malformed/nonfinite context and dangling identities', () => {
    expect(() => run(converter(), { output_power_w: Infinity })).toThrow('Invalid functional');
    const c = converter();
    expect(() =>
      evaluateFunctionalEngineering(
        { version: 'functional-engineering.v2', uses: [use(c), use(c)] },
        [{ id: 'device', component_id: c.id }],
        [c],
      ),
    ).toThrow('Ambiguous');
  });
  it('nominal charger class never becomes an actual charge-voltage rejection', () => {
    const c = record('dccharger', [
      fact('output_voltage_nominal', 12, 'V', { basis: 'nominal', direction: 'output' }),
      fact('output_voltage_range', { min: 13.9, max: 14.6 }, 'V', { direction: 'output' }),
    ]);
    expect(check(run(c, { output_voltage_v: 14.4 }), 'output_voltage')?.truth).toBe('YES');
  });
  it('source-specific nominal scope guards are versioned and never remove a model hold', () => {
    const f = fact('reference_shunt_current', 500, 'A', {
      basis: 'nominal',
      direction: 'none',
      electrical_domain: 'none',
      unresolved_conditions: [
        'Nominal transfer is not independently sourced measurement maximum, circuit ampacity or battery limit',
      ],
      disposition: 'evidence_ambiguity',
    });
    expect(qualifyEngineeringProperty(f).typed).toBe(false);
    expect(qualifyEngineeringProperty(f, 'functional-v1').typed).toBe(true);
    f.unresolved_conditions.push('Wrong sibling model column');
    expect(qualifyEngineeringProperty(f, 'functional-v1').typed).toBe(false);
  });
  it('thermal locations use authoritative explicit meanings without changing legacy replay', () => {
    const f = fact('installed_ambient_max', 55, 'degC', {
      basis: 'installation',
      direction: 'none',
      electrical_domain: 'none',
    });
    expect(qualifyEngineeringProperty(f).typed).toBe(false);
    expect(qualifyEngineeringProperty(f, 'functional-v1').typed).toBe(true);
    f.conditions = [{ key: 'measurement_point', unit: 'text', value: 'battery_cell' }];
    expect(qualifyEngineeringProperty(f, 'functional-v1').typed).toBe(false);
  });
  it('contradictory explicit installed conditions cannot qualify another operating point', () => {
    expect(() =>
      run(converter(), {
        input_voltage_v: 48,
        conditions: [{ key: 'input_voltage_v', unit: 'V', value: 24 }],
      }),
    ).toThrow('conflicts');
  });
  it('disconnect carry capacity never becomes fuse interrupting capability', () => {
    const c = record('switch', [
      fact('contact_current', 300, 'A', { basis: 'continuous', direction: 'bidirectional' }),
      fact('max_contact_voltage', 48, 'V', { basis: 'absolute', direction: 'bidirectional' }),
    ]);
    const r = run(c, {
      switch_closed: true,
      current_a: 200,
      input_voltage_v: 24,
      prospective_fault_a: 1000,
    });
    expect(check(r, 'contact_current')?.truth).toBe('YES');
    expect(check(r, 'fault_interruption')?.truth).toBe('NO');
    expect(r.diagnostic_status).toBe('BLOCKED');
  });
  it('peak duration, continuous duty and cable prerequisites remain independent', () => {
    const f = fact('contact_current', 500, 'A', {
      basis: 'peak',
      direction: 'bidirectional',
      conditions: [
        { key: 'duration_s', value: 300, unit: 's' },
        { key: 'cable_configuration', value: 'source-specified cable', unit: 'text' },
      ],
    });
    const c = record('switch', [f]);
    expect(
      check(run(c, { current_a: 400, rating_basis: 'continuous' }), 'contact_current')?.truth,
    ).toBe('UNKNOWN');
    expect(
      check(
        run(c, {
          current_a: 400,
          rating_basis: 'peak',
          duration_s: 60,
          conditions: [
            { key: 'duration_s', value: 60, unit: 's' },
            { key: 'cable_configuration', value: 'source-specified cable', unit: 'text' },
          ],
        }),
        'contact_current',
      )?.truth,
    ).toBe('YES');
    expect(
      check(
        run(c, {
          current_a: 400,
          rating_basis: 'peak',
          duration_s: 400,
          conditions: [
            { key: 'duration_s', value: 400, unit: 's' },
            { key: 'cable_configuration', value: 'source-specified cable', unit: 'text' },
          ],
        }),
        'contact_current',
      )?.truth,
    ).toBe('UNKNOWN');
  });
  it('a calibrated shunt transfer does not create supply capacity or measurement maximum', () => {
    const c = record('monitor', [fact('input_voltage_range', { min: 6.5, max: 70 }, 'V')]);
    const r = run(c, {
      input_voltage_v: 24,
      installed_shunt: { current_a: 500, drop_mv: 50, configured: true, zero_calibrated: true },
      measured_current_a: 100,
      measured_drop_mv: 10,
    });
    expect(c.power_paths).toEqual([]);
    expect(r.calculations[0]?.value).toBe(10);
    expect(check(r, 'measurement_limit')?.truth).toBe('UNKNOWN');
    expect(check(r, 'calibration')?.truth).toBe('YES');
  });
  for (const [series, parallel] of [
    [1, 1],
    [2, 1],
    [1, 2],
    [2, 2],
  ])
    it(`PV ${series}S${parallel}P keeps physical counts, series voltage and parallel current distinct`, () => {
      const f = pvFixture(series!, parallel!);
      const r = evaluateFunctionalEngineering(f.context, f.instances, f.catalog);
      expect(r.calculations.find((c) => c.id === 'array.s0.voc')?.value).toBe(24 * series!);
      expect(r.calculations.find((c) => c.id === 'array.tracker.isc')?.value).toBe(6 * parallel!);
      expect(r.calculations.find((c) => c.id === 'array.tracker.imp')?.value).toBe(5 * parallel!);
      expect(r.calculations.find((c) => c.id === 'array.tracker.pmax')?.value).toBe(
        100 * series! * parallel!,
      );
      expect(r.diagnostic_status).toBe('UNRESOLVED');
    });
  it('unowned tracker labels cannot establish a whole-device current budget', () => {
    const f = pvFixture(1, 2, 10);
    f.context.arrays![0]!.strings[1]!.tracker_id = 'another-label';
    const r = evaluateFunctionalEngineering(f.context, f.instances, f.catalog);
    expect(r.checks.find((c) => c.id === 'array.whole_input_isc')?.truth).toBe('UNKNOWN');
    expect(r.checks.some((c) => c.id.endsWith('.grouping') && c.truth === 'UNKNOWN')).toBe(true);
  });
  it('rejects duplicated physical modules and split controller-budget contexts', () => {
    const f = pvFixture(1, 2);
    f.context.arrays![0]!.strings[1]!.module_instance_ids =
      f.context.arrays![0]!.strings[0]!.module_instance_ids;
    expect(() => evaluateFunctionalEngineering(f.context, f.instances, f.catalog)).toThrow(
      'reused',
    );
    const g = pvFixture(1, 1);
    g.context.arrays!.push({ ...g.context.arrays![0]!, id: 'second' });
    expect(() => evaluateFunctionalEngineering(g.context, g.instances, g.catalog)).toThrow('split');
  });
  it('cold coefficient domains and wrong typed-source values remain unresolved', () => {
    const f = pvFixture(1, 1);
    f.context.arrays![0]!.cell_temperature_c = -10;
    let r = evaluateFunctionalEngineering(f.context, f.instances, f.catalog);
    expect(r.checks.find((c) => c.id === 'array.m0.0.cold_voc')?.truth).toBe('UNKNOWN');
    const g = pvFixture(1, 1);
    g.solar.engineering_profile!.pv!.voc_v!.value = 999;
    r = evaluateFunctionalEngineering(g.context, g.instances, g.catalog);
    expect(r.checks.find((c) => c.id === 'array.m0.0.source_binding')?.truth).toBe('UNKNOWN');
    expect(r.calculations.some((c) => c.id.endsWith('.voc'))).toBe(false);
  });
  it('boolean isolation permissions preserve false versus unknown', () => {
    const c = record('dccharger', [
      fact('pv_battery_isolation', false, 'boolean', {
        basis: 'descriptive',
        direction: 'none',
        electrical_domain: 'none',
      }),
    ]);
    expect(check(run(c, { requires_isolation: true }), 'isolation')?.truth).toBe('NO');
    expect(check(run(converter(), { requires_isolation: true }), 'isolation')?.truth).toBe(
      'UNKNOWN',
    );
  });
  it('does not silently reuse one physical converter as two independent sources', () => {
    const c = converter();
    const context: FunctionalEngineeringContext = {
      version: 'functional-engineering.v2',
      uses: [use(c), use(c, { id: 'second' })],
    };
    expect(
      evaluateFunctionalEngineering(
        context,
        [{ id: 'device', component_id: c.id }],
        [c],
      ).checks.some((c) => c.id.endsWith('shared_occupancy') && c.truth === 'UNKNOWN'),
    ).toBe(true);
  });
  it('Phase4 supporting monitoring roles are product independent and Phase5 replays provisional diagnostics', () => {
    const generation = generateArchitectures({
      schema_version: '2.0.0',
      assumptions: [],
      requirements: {
        id: 'fixture.supporting',
        fixed_house_voltage_v: 24,
        loads: [],
        charging_sources: [],
        functional_requirements: {
          version: 'functional-engineering.v1',
          roles: [{ id: 'monitor', kind: 'monitoring' }],
        },
      },
    });
    expect(generation.candidates[0]!.required_roles[0]!.function).toBe('monitoring');
    const c = record('monitor', [fact('input_voltage_range', { min: 6.5, max: 70 }, 'V')]);
    const result = evaluateProductSelection({
      schema_version: '1.0.0',
      generation,
      candidate_id: generation.candidates[0]!.id,
      corpus: [c],
      fixed_existing: [],
      assemblies: [],
      functional_engineering: {
        context: { version: 'functional-engineering.v2', uses: [use(c, { input_voltage_v: 24 })] },
        instances: [{ id: 'device', component_id: c.id }],
      },
    });
    expect(result.functional_engineering?.checks.some((c) => c.truth === 'YES')).toBe(true);
    expect(result.roles[0]!.candidates[0]!.status).toBe('UNRESOLVED');
    expect(parseProductSelection(serializeProductSelection(result))).toEqual(result);
  });
  it('Phase3 preserves a provisional adverse NO without authoritative rejection', () => {
    const c = converter();
    const passport = evaluateInstalledSystem(
      {
        assumptions: [],
        requirements: {
          id: 'fixture.installed',
          supplies: [],
          load_states: [],
          battery_banks: [],
          functional_engineering: {
            version: 'functional-engineering.v2',
            uses: [use(c, { input_voltage_v: 48, direction: 'reverse' })],
          },
        },
        architecture: {
          installation: {
            schema_version: '1.0.0',
            id: 'fixture.installed',
            name: 'Synthetic functional integration',
            status: 'candidate',
            component_instances: [{ id: 'device', component_id: c.id, status: 'selected' }],
          },
          power_topology: {
            domains: [{ id: 'house', kind: 'dc', nominal_voltage_v: 48 }],
            bindings: [],
            edges: [],
          },
        },
      },
      [c],
    );
    expect(passport.result.status).toBe('unresolved');
    expect(passport.functional_engineering?.checks.some((c) => c.truth === 'NO')).toBe(true);
    expect(passport.result.installation_safety).toBe('not_evaluated');
    expect(parseEngineeringPassport(serializeEngineeringPassport(passport))).toEqual(passport);
  });
  it('exact Phase5 provisional NO stays unresolved through the normal Phase3 handoff', () => {
    const c = converter();
    const generation = generateArchitectures({
        schema_version: '2.0.0',
        assumptions: [],
        requirements: {
          id: 'fixture.convert',
          fixed_house_voltage_v: 48,
          loads: [
            { id: 'load', domain: { kind: 'dc', nominal_voltage_v: 12 }, required_power_w: 60 },
          ],
          charging_sources: [],
        },
      }),
      candidate = generation.candidates[0]!,
      role = candidate.required_roles[0]!;
    const context: FunctionalEngineeringContext = {
      version: 'functional-engineering.v2',
      uses: [
        use(c, {
          instance_id: role.id,
          input_voltage_v: 48,
          output_voltage_v: 12,
          direction: 'reverse',
        }),
      ],
    };
    const result = evaluateProductSelection({
      schema_version: '1.0.0',
      generation,
      candidate_id: candidate.id,
      corpus: [c],
      fixed_existing: [{ role_id: role.id, component_id: c.id }],
      assemblies: [],
      functional_engineering: {
        context,
        instances: [{ id: role.id, component_id: c.id, role_id: role.id }],
      },
    });
    const product = result.roles[0]!.candidates[0]!;
    expect(product.status).toBe('UNRESOLVED');
    expect(product.bindings[0]!.gates.some((g) => g.truth === 'UNKNOWN')).toBe(true);
    const witness = product.bindings.find(
      (b) =>
        b.witness.interfaces.dc === 'function.input' &&
        b.witness.interfaces.output === 'function.output' &&
        Object.values(b.witness.paths).every((p) => p !== null),
    )!;
    const handoff = bindProductSelection(
      result,
      [{ role_id: role.id, component_id: c.id, binding_id: witness.id }],
      { functional_engineering: context },
    );
    const passport = evaluateInstalledSystem(handoff.input, handoff.catalog);
    expect(passport.result.status).toBe('unresolved');
    expect(
      passport.decisions.some(
        (d) =>
          d.code === 'inherited_mandatory_condition' &&
          JSON.stringify(d.inputs).includes('functional_diagnostic_blocked'),
      ),
    ).toBe(false);
  });
});

describe('Oct19 code-gate failing reproductions', () => {
  it('A: unreviewed source range NO cannot become an authoritative passport block', () => {
    const c = converter();
    const r = run(c, { input_voltage_v: 48 });
    expect(check(r, 'input_voltage')?.truth).toBe('NO');
    expect(check(r, 'input_voltage')).toHaveProperty('authority.kind', 'provisional_source');
  });
  it('B: legacy prose alone cannot manufacture a qualified peak-duty permission in the new evaluator', () => {
    const c = record('converter', [
      fact('peak_loading_pattern', '3s at150%; preceding100s at100% or10s at40%', 'text', {
        basis: 'descriptive',
        direction: 'none',
        electrical_domain: 'none',
      }),
    ]);
    expect(c.engineering_profile!.functional_model!.functions[0]!.peak_duty).toBeUndefined();
  });
  it('C: an unequal parallel group plus a healthy tracker cannot satisfy a whole input ceiling', () => {
    const f = pvFixture(1, 3);
    f.context.arrays![0]!.strings[1]!.module_instance_ids.push('extra');
    f.instances.push({ id: 'extra', component_id: f.solar.id });
    f.context.arrays![0]!.strings[2]!.tracker_id = 'healthy';
    const r = evaluateFunctionalEngineering(f.context, f.instances, f.catalog);
    expect(r.checks.find((c) => c.id === 'array.whole_input_isc')?.truth).toBe('UNKNOWN');
  });
});

describe('v2 authority, duty scope and complete PV aggregates', () => {
  const chain = (
    c: ComponentLibraryRecord,
    kind: 'converter' | 'switch',
    patch: Partial<FunctionalEngineeringUse>,
  ) => {
    const generation = generateArchitectures({
      schema_version: '2.0.0',
      assumptions: [],
      requirements: {
        id: 'test.gate',
        fixed_house_voltage_v: 48,
        loads: [
          {
            id: 'load',
            domain: { kind: 'dc', nominal_voltage_v: kind === 'converter' ? 12 : 48 },
            required_power_w: 60,
          },
        ],
        charging_sources: [],
        ...(kind === 'switch'
          ? {
              functional_requirements: {
                version: 'functional-engineering.v1',
                roles: [{ id: 'disconnect', kind: 'disconnect' }],
              },
            }
          : {}),
      },
    });
    const candidate = generation.candidates[0]!;
    const role = candidate.required_roles.find(
      (r) => r.function === (kind === 'converter' ? 'dc_conversion' : 'disconnect'),
    )!;
    const context: FunctionalEngineeringContext = {
      version: 'functional-engineering.v2',
      uses: [use(c, { instance_id: role.id, ...patch })],
    };
    const selection = evaluateProductSelection({
      schema_version: '1.0.0',
      generation,
      candidate_id: candidate.id,
      corpus: [c],
      fixed_existing: [{ role_id: role.id, component_id: c.id }],
      assemblies: [],
      functional_engineering: {
        context,
        instances: [{ id: role.id, component_id: c.id, role_id: role.id }],
      },
    });
    const product = selection.roles.find((r) => r.role.id === role.id)!.candidates[0]!;
    const binding = product.bindings.find(
      (b) =>
        Object.values(b.witness.interfaces).every((p) => p !== null) &&
        new Set(Object.values(b.witness.interfaces)).size ===
          Object.values(b.witness.interfaces).length &&
        Object.values(b.witness.paths).every((p) => p !== null),
    )!;
    const handoff = bindProductSelection(
      selection,
      [{ role_id: role.id, component_id: c.id, binding_id: binding.id }],
      { functional_engineering: context },
    );
    const passport = evaluateInstalledSystem(handoff.input, handoff.catalog);
    expect(parseEngineeringPassport(serializeEngineeringPassport(passport))).toEqual(passport);
    return { selection, product, handoff, passport };
  };
  it('retains provisional source NO as an unresolved passport caution through all phases and fixed equipment', () => {
    const { product, passport, handoff } = chain(converter(), 'converter', { input_voltage_v: 48 });
    expect(product.status).toBe('UNRESOLVED');
    expect(
      handoff.input.requirements.mandatory_conditions!.every((c) => c.status !== 'blocked'),
    ).toBe(true);
    const no = passport.functional_engineering!.checks.find((c) =>
      c.id.endsWith('.input_voltage'),
    )!;
    expect(no).toMatchObject({ truth: 'NO', authority: { kind: 'provisional_source' } });
    expect(passport.decisions.find((d) => d.id === 'functional:' + no.id)).toMatchObject({
      status: 'unresolved',
      inputs: { diagnostic_truth: 'NO', authority: { kind: 'provisional_source' } },
    });
    expect(passport.result.status).toBe('unresolved');
  });
  it('requires source authority for ordinary-contact identity before an OCPD rejection', () => {
    const r = chain(record('switch', []), 'switch', { prospective_fault_a: 1000 });
    recordResidualProof('ordinary-contact-unreviewed-fixture', r);
    expect(r.product.status).toBe('UNRESOLVED');
    expect(r.passport.result.status).toBe('unresolved');
    expect(
      r.passport.functional_engineering!.checks.find((c) => c.id.endsWith('.fault_interruption')),
    ).toMatchObject({
      truth: 'NO',
      authority: { kind: 'provisional_source' },
      inputs: { premise_origin: 'source_owned_function_identity_requires_admission' },
    });
    const admitted = verifySyntheticRecord({
      ...record('switch', []),
      verification_status: 'verified' as const,
    });
    const known = chain(admitted, 'switch', { prospective_fault_a: 1000 });
    recordResidualProof('ordinary-contact-admitted-fixture', known);
    expect(known.product.status).toBe('BLOCKED');
    expect(known.passport.result.status).toBe('blocked');
    expect(
      known.handoff.input.requirements.mandatory_conditions!.some((c) => c.status === 'blocked'),
    ).toBe(true);
    expect(
      known.passport.functional_engineering!.checks.find((c) =>
        c.id.endsWith('.fault_interruption'),
      ),
    ).toMatchObject({ truth: 'NO', authority: { kind: 'admitted_source' } });
  });
  it('requires a current content-bound admission, not a verified status label, for a source NO', () => {
    const c = converter();
    const labelled = { ...c, verification_status: 'verified' as const };
    expect(check(run(labelled, { input_voltage_v: 48 }), 'input_voltage')?.authority?.kind).toBe(
      'provisional_source',
    );
    const content: Omit<CanonicalVerificationEvent, 'id'> = {
      revision: 1,
      policy_version: 'canonical-engineering-verification.v1',
      actor: { kind: 'operator_label', identifier: 'Synthetic regression only' },
      authority_boundary: 'trusted_local_operator',
      recorded_at: '2026-10-19T00:00:00Z',
      component_id: c.id,
      content_snapshot: canonicalEngineeringContent(labelled),
      content_digest: canonicalEngineeringDigest(labelled),
      lineage_digest: canonicalLineageDigest(labelled),
      promotion_binding: {
        job_id: 'synthetic',
        approval_digest: digest,
        promotion_digest: digest,
        write_digest: digest,
      },
    };
    const admitted = {
      ...labelled,
      engineering_verification_history: [{ id: canonicalVerificationEventId(content), ...content }],
    };
    const r = run(admitted, { input_voltage_v: 48 });
    const no = check(r, 'input_voltage')!;
    expect(no.authority?.kind).toBe('admitted_source');
    expect(functionalCheckStatus(no, r.version)).toBe('blocked');
    expect(chain(admitted, 'converter', { input_voltage_v: 48 }).passport.result.status).toBe(
      'blocked',
    );
    expect(
      check(run({ ...admitted, model: 'changed' }, { input_voltage_v: 48 }), 'input_voltage')
        ?.authority?.kind,
    ).toBe('provisional_source');
  });
  it('replays the v1 numerical and authority boundary explicitly and refuses silent model migration', () => {
    const legacy = prepareV1(converter() as never) as unknown as ComponentLibraryRecord;
    const context: FunctionalEngineeringContext = {
      version: 'functional-engineering.v1',
      uses: [use(legacy, { input_voltage_v: 48 })],
    };
    const r = evaluateFunctionalEngineering(
      context,
      [{ id: 'device', component_id: legacy.id }],
      [legacy],
    );
    expect(r.version).toBe('functional-engineering.v1');
    expect(r.rule_data.version).toBe('1.0.0');
    expect(functionalCheckStatus(check(r, 'input_voltage')!, r.version)).toBe('blocked');
    expect(() =>
      evaluateFunctionalEngineering(
        { ...context, version: 'functional-engineering.v2' },
        [{ id: 'device', component_id: legacy.id }],
        [legacy],
      ),
    ).toThrow('explicit re-preparation');
  });
  it.each([
    'different prose entirely',
    'changed Note reference',
    '3s at150%; preceding100s at100% or10s at40%',
  ])('typed duty is independent of descriptive wording: %s', (text) => {
    const c = record('converter', [
      fact('output_power', 120, 'W', { basis: 'continuous', direction: 'output' }),
      fact('output_power', 180, 'W', {
        basis: 'peak',
        direction: 'output',
        conditions: [
          { key: 'duration_s', value: 3, unit: 's' },
          { key: 'load', value: 'rated', unit: 'text' },
        ],
        unresolved_conditions: ['Explicit producer-reviewed duty applicability'],
      }),
      fact('peak_loading_pattern', text, 'text', {
        basis: 'descriptive',
        direction: 'none',
        electrical_domain: 'none',
      }),
    ]);
    const contract = typedPeak(c);
    const prepared = prepareFunctionalProduct(c, {
      version: 'functional-product-preparation.v2',
      peak_duties: [contract],
    });
    const operating = {
      mode: 'conversion',
      output_power_w: 180,
      rating_basis: 'peak' as const,
      duration_s: 3,
      duty_history: { duration_s: 10, fraction_of_continuous: 0.4 },
    };
    expect(check(run(prepared, operating), 'real_power')?.truth).toBe('YES');
    expect(check(run(prepared, { ...operating, mode: undefined }), 'real_power')?.truth).toBe(
      'UNKNOWN',
    );
    expect(check(run(prepared, { ...operating, duration_s: 4 }), 'peak_duration')?.truth).toBe(
      'NO',
    );
    expect(
      check(run(prepared, { ...operating, duty_history: undefined }), 'peak_recovery')?.truth,
    ).toBe('UNKNOWN');
    expect(
      check(run(prepared, { ...operating, rating_basis: 'continuous' }), 'real_power')?.truth,
    ).toBe('NO');
    expect(
      check(
        run(
          prepareFunctionalProduct(c, {
            version: 'functional-product-preparation.v2',
            peak_duties: [{ ...contract, unresolved_conditions: ['Unresolved model scope'] }],
          }),
          operating,
        ),
        'real_power',
      )?.truth,
    ).toBe('UNKNOWN');
    expect(() =>
      prepareFunctionalProduct(c, {
        version: 'functional-product-preparation.v2',
        peak_duties: [{ ...contract, recovery_alternatives: [] }],
      }),
    ).toThrow('Unqualified');
    expect(() =>
      prepareFunctionalProduct(c, {
        version: 'functional-product-preparation.v2',
        peak_duties: [{ ...contract, model: 'sibling' }],
      }),
    ).toThrow('Unqualified');
    expect(() =>
      prepareFunctionalProduct(c, {
        version: 'functional-product-preparation.v2',
        peak_duties: [
          {
            ...contract,
            reference_conditions: [{ key: 'ambient_temperature_c', value: 25, unit: 'degC' }],
          },
        ],
      }),
    ).toThrow('Unqualified');
  });
  it.each([
    'mixed',
    'unsupported',
    'missing_reference',
    'missing_current',
    'missing_factor',
    'missing_reference_binding',
    'forged_reference',
    'unmodeled_source_condition',
  ])('withholds all whole-device positive totals for %s in either order', (failure) => {
    const f = pvFixture(1, 3);
    const a = f.context.arrays![0]!;
    const controller = f.catalog[1]!;
    controller.engineering_profile!.source_specification!.facts.push(
      fact('nominal_pv_power', 1000, 'W', { id: 'fixture.nominal', basis: 'nominal' }),
    );
    f.context.uses[0]!.output_power_w = 50;
    f.context.uses[0]!.efficiency_assumption = {
      fraction: 1,
      rationale: 'Synthetic controlled reference',
    };
    a.strings[2]!.tracker_id = 'healthy';
    controller.engineering_profile!.trackers!.push({
      ...controller.engineering_profile!.trackers![0]!,
      id: 'healthy',
    });
    if (failure === 'mixed') {
      a.strings[1]!.module_instance_ids.push('extra');
      f.instances.push({ id: 'extra', component_id: f.solar.id });
    }
    if (failure === 'unsupported')
      controller.engineering_profile!.trackers![0]!.grouping_status = 'unknown';
    if (failure === 'missing_reference') delete a.spectrum;
    if (failure === 'missing_current') delete f.solar.engineering_profile!.pv!.isc_a;
    if (failure === 'missing_factor') delete a.current_upper_factors;
    if (failure === 'missing_reference_binding')
      f.solar.engineering_profile!.pv!.reference_cell_c!.evidence_ids = [];
    if (failure === 'forged_reference') {
      f.solar.engineering_profile!.pv!.reference_cell_c!.value = 26;
      a.cell_temperature_c = 26;
    }
    if (failure === 'unmodeled_source_condition')
      f.solar
        .engineering_profile!.source_specification!.facts.find((f) => f.quantity === 'pv_vmp')!
        .conditions.push({ key: 'unmodeled_reference', unit: 'text', value: 'unknown' });
    for (const order of [false, true]) {
      if (order) {
        a.strings.reverse();
        f.instances.reverse();
        f.catalog.reverse();
      }
      const r = evaluateFunctionalEngineering(f.context, f.instances, f.catalog);
      for (const suffix of ['whole_input_isc', 'power_budget', 'regulated_power_balance'])
        expect(r.checks.find((c) => c.id === 'array.' + suffix)?.truth).not.toBe('YES');
      expect(new Set(a.strings.flatMap((s) => s.module_instance_ids)).size).toBe(
        f.instances.length - 1,
      );
    }
  });
  it('complete supported groups still prove a real current NO and incomplete groups retain independent Voc NO', () => {
    const f = pvFixture(3, 2, 5);
    let r = evaluateFunctionalEngineering(f.context, f.instances, f.catalog);
    expect(r.checks.find((c) => c.id === 'array.whole_input_isc')?.truth).toBe('NO');
    delete f.context.arrays![0]!.current_upper_factors;
    r = evaluateFunctionalEngineering(f.context, f.instances, f.catalog);
    expect(r.checks.find((c) => c.id === 'array.whole_input_isc')?.truth).toBe('UNKNOWN');
    expect(r.checks.some((c) => c.id.endsWith('.absolute_voc') && c.truth === 'NO')).toBe(true);
  });
  it('uses declared string count for ownership and sharing even when a string loses rated power', () => {
    const f = pvFixture(3, 2, 5);
    const controller = f.catalog[1]!;
    const tracker = controller.engineering_profile!.trackers![0]!;
    const grouping = () => {
      const result = evaluateFunctionalEngineering(
        currentFunctionalRatingContext(f.context),
        f.instances,
        f.catalog,
      );
      return {
        row: result.checks.find(({ id }) => id === 'array.' + tracker.id + '.grouping'),
        voc: result.checks.find(({ id }) => id.endsWith('.string0.absolute_voc')),
        secondVoc: result.checks.find(({ id }) => id.endsWith('.string1.absolute_voc')),
        secondColdVoc: result.checks.find(({ id }) => id === 'array.m1.0.cold_voc'),
        whole: result.checks.find(({ id }) => id === 'array.whole_input_isc'),
      };
    };
    delete tracker.input_sharing;
    expect(grouping().row).toMatchObject({ truth: 'UNKNOWN', inputs: { parallel_sharing: null } });
    tracker.input_sharing = 'prohibited';
    expect(grouping().row?.truth).toBe('NO');
    tracker.input_sharing = 'permitted';
    expect(grouping().row?.truth).toBe('YES');
    const incomplete = structuredClone(f.solar);
    incomplete.id = 'missing-power';
    delete incomplete.engineering_profile!.pv!.pmax_w;
    f.catalog.push(incomplete);
    const second = f.context.arrays![0]!.strings[1]!;
    f.instances.find(({ id }) => id === second.module_instance_ids[0])!.component_id =
      incomplete.id;
    const withdrawn = grouping();
    expect(withdrawn.row).toMatchObject({
      truth: 'UNKNOWN',
      inputs: { qualified_strings: 1, complete: false },
    });
    expect(withdrawn.voc?.truth).toBe('NO');
    expect(withdrawn.secondVoc?.truth).toBe('NO');
    expect(withdrawn.secondColdVoc?.truth).toBe('YES');
    expect(withdrawn.whole?.truth).toBe('UNKNOWN');
    delete tracker.input_sharing;
    expect(grouping().row?.truth).toBe('UNKNOWN');
    tracker.input_sharing = 'prohibited';
    expect(grouping().row?.truth).toBe('NO');
    f.context.arrays![0]!.strings.pop();
    expect(grouping().row).toMatchObject({
      truth: 'YES',
      inputs: { parallel_sharing: 'not_required' },
    });
  });
});

describe('residual premise and peak-mode applicability', () => {
  // Optional stdout receipts capture real API calls over portable project fixtures.
  // No source, authority or file-store event is written, even in proof mode.
  const capture = recordResidualProof;
  const chain = (
    c: ComponentLibraryRecord,
    extra?: ComponentLibraryRecord,
    output?: number,
    input: number | undefined = 24,
    patch: Partial<FunctionalEngineeringUse> = {},
  ) => {
    const generation = generateArchitectures({
      schema_version: '2.0.0',
      assumptions: [],
      requirements: {
        id: 'fixture.residual',
        fixed_house_voltage_v: 24,
        loads: [
          { id: 'load', domain: { kind: 'dc', nominal_voltage_v: 12 }, required_power_w: 60 },
        ],
        charging_sources: [],
      },
    });
    const candidate = generation.candidates[0]!,
      role = candidate.required_roles[0]!;
    const context: FunctionalEngineeringContext = {
      version: 'functional-engineering.v2',
      uses: [
        use(c, {
          instance_id: role.id,
          ...(input === undefined ? {} : { input_voltage_v: input }),
          output_voltage_v: 12,
          ...patch,
        }),
      ],
    };
    context.uses[0] = JSON.parse(JSON.stringify(context.uses[0]));
    const instances: { id: string; component_id: string; role_id?: string }[] = [
      { id: role.id, component_id: c.id, role_id: role.id },
    ];
    const catalog = [c];
    if (extra) {
      catalog.push(extra);
      instances.push({ id: 'extra', component_id: extra.id });
      const fn = extra.engineering_profile!.functional_model!.functions[0]!;
      context.uses.push(
        use(extra, {
          id: 'extra-use',
          instance_id: 'extra',
          ...(output === undefined ? {} : { output_voltage_v: output }),
        }),
      );
      context.connections = [
        {
          id: 'wire',
          from_use_id: 'extra-use',
          to_use_id: 'use',
          kind: 'power',
          from_port_id: fn.interfaces.find((i) => i.role === 'ac_output')!.port_id,
          to_port_id: 'function.input',
        },
      ];
    }
    const selection = evaluateProductSelection({
      schema_version: '1.0.0',
      generation,
      candidate_id: candidate.id,
      corpus: catalog,
      fixed_existing: [{ role_id: role.id, component_id: c.id }],
      assemblies: [],
      functional_engineering: { context, instances },
    });
    const product = selection.roles[0]!.candidates[0]!;
    const binding = product.bindings.find(
      (b) =>
        b.witness.interfaces.dc === 'function.input' &&
        b.witness.interfaces.output === 'function.output' &&
        Object.values(b.witness.paths).every((p) => p !== null),
    )!;
    const handoff = bindProductSelection(
      selection,
      [{ role_id: role.id, component_id: c.id, binding_id: binding.id }],
      { functional_engineering: context },
    );
    // This is explicit hypothetical extra installed inventory, not a new supply
    // edge or a claim that an unreviewed product has an authoritative AC role.
    if (extra)
      handoff.input.architecture.installation.component_instances!.push({
        id: 'extra',
        component_id: extra.id,
        status: 'selected',
      });
    const passport = evaluateInstalledSystem(handoff.input, handoff.catalog);
    expect(parseProductSelection(serializeProductSelection(selection))).toEqual(selection);
    expect(parseEngineeringPassport(serializeEngineeringPassport(passport))).toEqual(passport);
    return { generation, selection, product, handoff, passport };
  };
  const predicate = (r: ReturnType<typeof chain>, id: string) =>
    r.passport.functional_engineering!.checks.find((c) => c.id === id)!;
  it('does not let an unreviewed source-domain premise block either consumer', () => {
    const r = chain(converter(), record('multifunction', []), 24);
    capture('source-domain-unreviewed', r);
    expect(predicate(r, 'wire.domain')).toMatchObject({
      truth: 'NO',
      authority: { kind: 'provisional_source' },
    });
    expect(r.product.status).toBe('UNRESOLVED');
    expect(r.passport.result.status).toBe('unresolved');
    expect(r.passport.decisions.find((d) => d.id === 'functional:wire.domain')).toMatchObject({
      status: 'unresolved',
      inputs: { diagnostic_truth: 'NO' },
    });
  });
  it('blocks the same domain contradiction only with content-bound synthetic source admission', () => {
    // Existing fixture-only verifier refuses production IDs. This models the
    // completed authority boundary in memory; it is not a manufacturer approval.
    const c = verifySyntheticRecord({ ...converter(), verification_status: 'verified' as const });
    const e = verifySyntheticRecord({
      ...record('multifunction', []),
      verification_status: 'verified' as const,
    });
    const r = chain(c, e, 24);
    capture('source-domain-admitted-fixture', r);
    expect(predicate(r, 'wire.domain')).toMatchObject({
      truth: 'NO',
      authority: { kind: 'admitted_source' },
    });
    expect(r.product.status).toBe('BLOCKED');
    expect(r.passport.result.status).toBe('blocked');
  });
  it.each([
    ['conflict', 12, 'NO', 'blocked'],
    ['equal', 24, 'YES', 'unresolved'],
    ['missing', undefined, 'UNKNOWN', 'unresolved'],
  ] as const)(
    'preserves independently declared wire voltage: %s',
    (_name, voltage, truth, status) => {
      const r = chain(converter(), record('multifunction', []), voltage);
      capture('project-voltage-' + _name, r);
      expect(predicate(r, 'wire.voltage')).toMatchObject({
        truth,
        authority: { kind: 'independent_rule' },
      });
      expect(r.passport.result.status).toBe(status);
      expect(r.product.status).toBe(status === 'blocked' ? 'BLOCKED' : 'UNRESOLVED');
    },
  );
  const peakRecord = (peakMode = 'dc_conversion_peak', baseMode = 'dc_conversion') =>
    record('converter', [
      fact('input_voltage_range', { min: 16.8, max: 33.6 }, 'V'),
      fact('output_voltage_range', { min: 9, max: 14 }, 'V', { direction: 'output' }),
      fact('output_power', 120, 'W', { basis: 'continuous', direction: 'output', mode: baseMode }),
      fact('output_power', 180, 'W', {
        basis: 'peak',
        direction: 'output',
        mode: peakMode,
        conditions: [
          { key: 'duration_s', unit: 's', value: 3 },
          { key: 'load', unit: 'text', value: 'rated' },
        ],
      }),
      fact('peak_loading_pattern', 'Project-authored typed recovery fixture', 'text', {
        basis: 'descriptive',
        direction: 'none',
        electrical_domain: 'none',
      }),
    ]);
  const operating: Partial<FunctionalEngineeringUse> = {
    mode: 'dc_conversion',
    rating_basis: 'peak',
    duration_s: 3,
    output_power_w: 180,
    duty_history: { duration_s: 10, fraction_of_continuous: 0.4 },
  };
  it.each([
    ['charging', 'dc_conversion'],
    ['dc_conversion_peak', 'charging'],
    ['unknown', 'dc_conversion'],
    ['dc_conversion_peak', 'unknown'],
  ])('rejects laundering source modes peak=%s continuous=%s', (peakMode, baseMode) => {
    const c = peakRecord(peakMode, baseMode),
      pk = typedPeak(c);
    let attempt: unknown;
    let accepted = false;
    try {
      const prepared = prepareFunctionalProduct(c, {
        version: 'functional-product-preparation.v2',
        peak_duties: [pk],
      });
      attempt = chain(prepared, undefined, undefined, 24, operating);
      accepted = true;
    } catch (e) {
      attempt = { rejected: String(e) };
    }
    capture('mode-rejection-' + peakMode + '-' + baseMode, attempt);
    expect(accepted).toBe(false);
    const held = prepareFunctionalProduct(c, {
      version: 'functional-product-preparation.v2',
      peak_duties: [
        {
          ...pk,
          unresolved_conditions: [
            'Cited source mode does not establish the requested conversion scope',
          ],
        },
      ],
    });
    const r = chain(held, undefined, undefined, 24, operating);
    capture('mode-held-' + peakMode + '-' + baseMode, r);
    expect(predicate(r, 'use.real_power').truth).toBe('UNKNOWN');
    expect(r.passport.result.status).toBe('unresolved');
  });
  it.each(['match', 'missing-mode', 'missing-history', 'duration-negative'] as const)(
    'evaluates actual peak scope and prerequisites: %s',
    (name) => {
      const c = peakRecord(),
        prepared = prepareFunctionalProduct(c, {
          version: 'functional-product-preparation.v2',
          peak_duties: [typedPeak(c)],
        });
      const patch = {
        ...operating,
        ...(name === 'missing-mode'
          ? { mode: undefined }
          : name === 'missing-history'
            ? { duty_history: undefined }
            : name === 'duration-negative'
              ? { duration_s: 4 }
              : {}),
      };
      const r = chain(prepared, undefined, undefined, 24, patch);
      capture('peak-' + name, r);
      expect(
        predicate(r, name === 'duration-negative' ? 'use.peak_duration' : 'use.real_power').truth,
      ).toBe(name === 'match' ? 'YES' : name === 'duration-negative' ? 'NO' : 'UNKNOWN');
      expect(r.passport.result.status).toBe('unresolved');
    },
  );
});

it('binds the fitted two-pole series circuit through Phase 5 and preserves incomplete wire ratings', () => {
  const f = pvFixture(2, 1);
  const [rawModule, rawController] = f.catalog as [ComponentLibraryRecord, ComponentLibraryRecord];
  rawController.engineering_profile!.source_specification!.facts.push(
    fact('startup_delta_exclusive_v', 5, 'V', { mode: 'startup' }),
    fact('running_delta_v', 1, 'V', { mode: 'running' }),
  );
  const module = verifySyntheticRecord({
    ...rawModule,
    verification_status: 'verified',
    ports: [{ id: 'function.output', domain: 'dc', direction: 'output', voltage_v: 20 }],
  } satisfies ComponentLibraryRecord);
  rawController.engineering_profile!.evidence =
    rawController.engineering_profile!.source_specification!.facts.map((fact) => ({
      ...rawModule.engineering_profile!.evidence[0]!,
      id: fact.id,
      model: rawController.model!,
    }));
  const controller = verifySyntheticRecord({
    ...rawController,
    verification_status: 'verified',
    capabilities: [{ id: 'pv', type: 'solar_energy_conversion' }],
    ports: [
      { id: 'function.input', domain: 'dc', direction: 'input', voltage_v: 40 },
      { id: 'function.battery', domain: 'dc', direction: 'output', voltage_v: 24, power_w: 200 },
    ],
    power_paths: [
      { id: 'pv', capability_id: 'pv', from_port: 'function.input', to_port: 'function.battery' },
    ],
  } satisfies ComponentLibraryRecord);
  const ocpd = verifySyntheticRecord({
    id: 'fixture.e1.pv-protector',
    verification_status: 'verified',
    manufacturer: 'Project fixture',
    model: 'Synthetic PV protector',
    ports: ['line', 'load'].map((id) => ({
      id,
      domain: 'dc' as const,
      direction: 'bidirectional' as const,
      voltage_v: 60,
    })),
    protection: {
      instances: [
        {
          id: 'ocpd',
          function: 'overcurrent',
          application: 'external_circuit',
          target: { kind: 'conductive_relationship', id: 'branch' },
        },
      ],
    },
    conductive_relationships: [
      {
        id: 'branch',
        participants: [
          { kind: 'port', id: 'line' },
          { kind: 'port', id: 'load' },
        ],
        constraints: [
          {
            id: 'carry',
            kind: 'continuous_rating',
            quantity: 'current',
            unit: 'A',
            domain: 'dc',
            value: 10,
          },
        ],
        interruption_capabilities: [
          {
            id: 'fault',
            kind: 'fault_current_interrupting',
            domain: 'dc',
            current: 100,
            voltage: 60,
          },
        ],
      },
    ],
  } satisfies ComponentLibraryRecord);
  const generation = generateArchitectures({
    schema_version: '2.0.0',
    assumptions: [
      {
        id: 'wiring',
        origin: 'project',
        statement:
          'Hypothetical separate PV conductors and fault budget for this controlled 25 degree C reference point.',
      },
    ],
    requirements: {
      id: 'fixture.e1.solar',
      fixed_house_voltage_v: 24,
      loads: [],
      storage: { required: false },
      charging_sources: [
        {
          id: 'sun',
          kind: 'solar',
          domain: { kind: 'pv_dc', nominal_voltage_v: 40 },
          required_output_power_w: 100,
        },
      ],
    },
  });
  const candidate = generation.candidates[0]!;
  const selection = evaluateProductSelection({
    schema_version: '1.0.0',
    generation,
    candidate_id: candidate.id,
    corpus: [controller],
    fixed_existing: [],
    assemblies: [],
  });
  const { role, candidates } = selection.roles[0]!;
  const binding = candidates[0]!.bindings.find((b) =>
    Object.values(b.witness.paths).includes('pv'),
  )!;
  const array = f.context.arrays![0]!;
  const string = array.strings[0]!;
  const members = string.module_instance_ids.map((id) => ({
    instance_id: id,
    port_id: 'function.output',
  }));
  const functional: FunctionalEngineeringContext = {
    ...f.context,
    uses: [
      {
        ...f.context.uses[0]!,
        instance_id: role.id,
        power_path_id: 'pv',
        mode: 'charging',
        direction: 'forward',
      },
    ],
  };
  const choices = [{ role_id: role.id, component_id: controller.id, binding_id: binding.id }];
  const edge = bindProductSelection(
    selection,
    choices,
  ).input.architecture.power_topology.edges.find(
    (entry) => entry.kind === 'power_path' && entry.power_path_id === 'pv',
  )!;
  const projectPoint: InstalledPvVoltage = {
    assumption_id: 'wiring',
    instance_id: role.id,
    pv_binding_id: edge.from,
    battery_binding_id: edge.to,
    regime: 'running',
    fault_present: false,
    output_enabled: true,
    terminal_pv_v: 25,
    terminal_battery_v: 24,
  };
  const cp = { instance_id: role.id, port_id: string.terminal_id };
  const wire = (id: string, from: typeof cp, to: typeof cp, voltage?: number) => ({
    id,
    string_id: string.id,
    from: { ...from, polarity: 'positive' as const },
    to: { ...to, polarity: 'negative' as const },
    ...(voltage === undefined ? {} : { voltage_rating_v: voltage }),
    ampacity_a: 12,
    resistance_ohm: 0.01,
    assumption_id: 'wiring',
  });
  const evaluate = (
    options: {
      voltage?: number;
      omitReturn?: boolean;
      swapReturn?: boolean;
      point?: InstalledPvVoltage;
    } = {},
  ) => {
    const returnWire = wire('negative-return', cp, members[0]!, 60);
    const positiveWire = wire('positive-feed', members[1]!, cp, 60);
    const handoff: SystemHandoffOptions = {
      functional_engineering: functional,
      pv_modules: members.map((m) => ({
        ...m,
        record: module,
        source_endpoint_id: 'domain.source.sun',
      })),
      fitted_wiring: {
        component_instances: [{ id: 'protector', component_id: ocpd.id, status: 'selected' }],
        component_records: [ocpd],
        ...(options.point
          ? { pv_voltage_bases: [{ edge_id: edge.id, basis: options.point }] }
          : {}),
      },
      installed_pv: {
        version: 'installed-pv-scenario.v3',
        controller_instance_id: role.id,
        module_instances: { [string.id]: members },
        pv: {
          controller_id: controller.id,
          strings: [
            {
              id: string.id,
              tracker_id: string.tracker_id,
              terminal_id: string.terminal_id,
              module_id: module.id,
              series_count: 2,
            },
          ],
          cell_min_c: 25,
          cell_max_c: 25,
          irradiance_w_m2: array.irradiance_w_m2,
          spectrum: array.spectrum,
          current_upper_factors: array.current_upper_factors,
        },
        circuit: {
          version: 'installed-pv-circuit.v1',
          wires: [
            ...(options.omitReturn
              ? []
              : [
                  {
                    ...returnWire,
                    from: {
                      ...returnWire.from,
                      polarity: options.swapReturn ? ('positive' as const) : ('negative' as const),
                    },
                  },
                ]),
            wire('series-link', members[0]!, members[1]!, options.voltage),
            { ...positiveWire, to: { ...positiveWire.to, polarity: 'positive' } },
          ],
          maximum_string_drop_v: 1,
          overcurrent_devices: [
            {
              string_id: string.id,
              instance_id: 'protector',
              relationship_id: 'branch',
              protection_id: 'ocpd',
              prospective_fault_a: 50,
            },
          ],
        },
      },
    };
    const bound = bindProductSelection(selection, choices, handoff);
    const passport = evaluateInstalledSystem(bound.input, bound.catalog);
    const request = recommendationRequest([{ selection, handoff }]);
    const result = evaluateRecommendation({
      ...request,
      construction: {
        mode: 'explicit',
        choices: [{ selection_digest: selection.result_digest, bindings: choices }],
      },
    });
    expect(result.options[0]?.passport).toEqual(passport);
    expect(result.warnings).toContain('tradeoffs_cover_selected_roles_only');
    if (options.voltage === 60 && !options.omitReturn && !options.swapReturn)
      expect(parseRecommendation(serializeRecommendation(result))).toEqual(result);
    return passport;
  };
  const decision = (report: ReturnType<typeof evaluateInstalledSystem>, suffix: string) =>
    report.decisions.find((d) => d.id === 'pv-circuit:' + role.id + ':' + suffix);
  const report = evaluate({ voltage: 60 });
  expect(decision(report, 's0.two_pole_topology')?.status).toBe('satisfied');
  expect(decision(report, 's0.voltage_drop')).toMatchObject({
    status: 'satisfied',
    inputs: { current_a: 6, resistance_ohm: 0.03 },
  });
  expect(decision(report, 's0.external_ocpd')?.status).toBe('satisfied');
  expect(decision(evaluate(), 'series-link.voltage')?.status).toBe('unresolved');
  expect(decision(evaluate(), 's0.external_ocpd')?.status).toBe('unresolved');
  expect(decision(evaluate({ voltage: 47 }), 'series-link.voltage')?.status).toBe('blocked');
  expect(
    decision(evaluate({ voltage: 60, omitReturn: true }), 's0.two_pole_topology')?.status,
  ).toBe('unresolved');
  expect(
    decision(evaluate({ voltage: 60, swapReturn: true }), 's0.two_pole_topology')?.status,
  ).toBe('blocked');
  expect(parseEngineeringPassport(serializeEngineeringPassport(report))).toEqual(report);
  const headroom = (point: InstalledPvVoltage) =>
    evaluate({ voltage: 60, point }).decisions.find(
      ({ id }) => id === 'functional:array.tracker.headroom',
    );
  expect(headroom(projectPoint)?.status).toBe('satisfied');
  expect(headroom({ ...projectPoint, regime: 'startup', terminal_pv_v: 29 })?.status).toBe(
    'blocked',
  );
  const partial = { ...projectPoint };
  delete partial.terminal_battery_v;
  expect(headroom(partial)?.status).toBe('unresolved');
  expect(headroom({ ...projectPoint, regime: 'overvoltage_recovery' })?.status).toBe('unresolved');
  expect(() => headroom({ ...projectPoint, battery_binding_id: edge.from })).toThrow(
    'exact selected path',
  );
  functional.uses[0]!.output_voltage_v = 25;
  expect(() => headroom(projectPoint)).toThrow('conflicts with the functional operating point');
});

it('requires a specific single-circuit DC declaration before projecting contact states', () => {
  function proposed(kind: string) {
    const initial = record(kind, []);
    const profile = initial.engineering_profile!;
    const d = profile.source_specification!;
    return prepareFunctionalProduct({
      ...initial,
      product_role: 'disconnect',
      engineering_profile: {
        ...profile,
        source_specification: {
          ...d,
          product: {
            ...d.product,
            role_proposal: {
              category: 'other',
              product_role: 'disconnect',
              source_fact_ids: [d.facts[0]!.id],
            },
          },
        },
      },
    });
  }
  const generic = proposed('switch');
  expect(generic.switching).toBeUndefined();
  const single = proposed('single_circuit_dc_switch');
  expect(single.verification_status).toBe('unverified');
  expect(single.conductive_relationships?.[0]?.participants).toEqual(
    single.ports!.map((p) => ({ kind: 'port', id: p.id })),
  );
  expect(single.switching?.configurations.map((c) => c.active_relationship_ids.length)).toEqual([
    0, 1,
  ]);
  expect(single.connection_points).toBeUndefined();
  expect(single.conductive_relationships?.[0]?.constraints).toBeUndefined();
});

it('joins distinct function, group and path witnesses without assuming tracker permission [solar-path]', ({
  task,
}) => {
  const rows: Observation[] = [];
  const run = (trial: string) => {
    const f = pvFixture(2, trial === 'parallel' ? 2 : 1);
    const controller = record(
      'mppt',
      [
        fact('functional_terminal_role', 'charge_controller.input', 'text', {
          basis: 'descriptive',
          disposition: 'retained_source_fact',
        }),
        fact('functional_terminal_role', 'charge_controller.battery', 'text', {
          basis: 'descriptive',
          direction: 'output',
          disposition: 'retained_source_fact',
        }),
        fact('internal_power_direction', 'Solar inlet feeds charge outlet', 'text', {
          basis: 'descriptive',
          mode: 'charging',
          direction: 'none',
          electrical_domain: 'none',
          disposition: 'retained_source_fact',
          conditions:
            trial === 'condition'
              ? [{ key: 'optional_hardware', unit: 'boolean', value: true }]
              : [],
          unresolved_conditions:
            trial === 'unproven' ? ['Applicable optional hardware unknown'] : [],
        }),
        fact('max_input_voc', 60, 'V', { basis: 'absolute', mode: 'pv_input' }),
        fact('max_input_isc', 8, 'A', { basis: 'absolute', mode: 'pv_input' }),
      ],
      'reviewed-source-assertions.v1',
      [
        {
          id: 'array-group',
          label: 'Solar inlet',
          direction: 'input',
          domain: 'dc',
          source_fact_ids: ['fixture.mppt.functional_terminal_role.0'],
        },
        {
          id: 'bank-group',
          label: 'Charge outlet',
          direction: 'output',
          domain: 'dc',
          source_fact_ids: ['fixture.mppt.functional_terminal_role.1'],
        },
      ],
    );
    if (trial !== 'lost')
      controller.engineering_profile!.source_specification!.power_paths = [
        {
          id: 'flow',
          from_port: 'array-group',
          to_port: 'bank-group',
          source_fact_ids: ['fixture.mppt.internal_power_direction.2'],
        },
      ];
    f.catalog[1] = controller;
    const path = controller.power_paths![0]!;
    Object.assign(f.context.uses[0]!, {
      power_path_id: path.id,
      mode: 'charging',
      direction: 'forward',
      output_power_w: 160,
      efficiency_assumption: {
        fraction: 0.8,
        rationale: 'Fictional comparison at the reference point',
      },
    });
    const a = f.context.arrays![0]!;
    for (const string of a.strings)
      string.terminal_id = trial === 'wrong' ? path.to_port : path.from_port;
    if (trial === 'exceeded') a.current_upper_factors!.isc = 2;
    if (trial === 'factor') delete a.current_upper_factors;
    const context = currentFunctionalRatingContext(
      f.context,
      true,
      undefined,
      trial === 'legacy' ? [] : f.catalog,
    );
    const result = evaluateFunctionalEngineering(context, f.instances, f.catalog);
    const read = (id: string, suffix: string) => {
      const check = result.checks.find((c) => c.id === 'array.' + suffix)!;
      rows.push({
        scenario: 'path',
        id,
        result: check.truth,
        evidence: [check.id, check.reason, ...check.fact_ids],
      });
      return check;
    };
    if (trial === 'reference') {
      const amperes = read('whole', 'whole_input_isc');
      expect(amperes.inputs).toMatchObject({ upperIsc: 6, source_limit: 8 });
      read('unassigned', 'tracker.grouping');
      const watts = read('reference', 'regulated_power_balance');
      expect(watts.inputs).toMatchObject({
        required_input_power_w: 200,
        nominal_reference_array_power_w: 200,
      });
      for (const check of [amperes, watts])
        expect(check.fact_ids).toEqual(
          expect.arrayContaining([
            'fixture.mppt.supported_function',
            'fixture.mppt.functional_terminal_role.0',
            'fixture.mppt.functional_terminal_role.1',
            'fixture.mppt.internal_power_direction.2',
          ]),
        );
    } else if (trial === 'factor') {
      read('factor', 'whole_input_isc');
      read('powerUnaffected', 'regulated_power_balance');
    } else
      read(
        trial,
        ['parallel', 'exceeded'].includes(trial) ? 'whole_input_isc' : 'regulated_power_balance',
      );
    return result;
  };
  const original = run('reference');
  for (const trial of ['legacy', 'exceeded', 'lost', 'wrong', 'condition', 'parallel', 'factor'])
    run(trial);
  expect(() => run('unproven')).toThrow('Unproven source power path');
  expect(run('restored')).toEqual(original);
  recordProof(task, 'solar-path', rows);
});

it('compares single solar path watts independently of tracker permission [reference]', ({
  task,
}) => {
  const rows: Observation[] = [];
  const runPoint = (scenario: string) => {
    const f = pvFixture(2, 1);
    const controller = f.catalog[1]!;
    const p = controller.engineering_profile!;
    delete p.trackers;
    p.source_specification!.facts.push(
      fact('nominal_pv_power', 200, 'W', {
        basis: 'nominal',
        mode: 'charging',
        conditions: [{ key: 'battery_voltage_v', value: 24, unit: 'V' }],
      }),
    );
    const path = controller.power_paths![0]!;
    const u = f.context.uses[0]!;
    Object.assign(u, {
      power_path_id: path.id,
      mode: 'charging',
      direction: 'forward',
      battery_nominal_voltage_v: 24,
      output_power_w: 160,
      efficiency_assumption: { fraction: 0.8, rationale: 'Fictional operating point' },
    });
    const a = f.context.arrays![0]!;
    if (scenario === 'lost') a.unavailable_pmax_members = ['m0.1'];
    if (scenario === 'wrong') a.strings[0]!.terminal_id = 'other';
    if (scenario === 'above') u.output_power_w = 161;
    if (scenario === 'series') delete f.solar.engineering_profile!.pv!.imp_a;
    if (scenario === 'voc') delete f.solar.engineering_profile!.pv!.voc_v;
    if (scenario === 'environment') a.cell_temperature_c = 30;
    if (scenario === 'class') delete u.battery_nominal_voltage_v;
    if (scenario === 'loss') delete u.efficiency_assumption;
    const current = currentFunctionalRatingContext(f.context);
    const result = evaluateFunctionalEngineering(current, f.instances, f.catalog);
    const checks = result.checks.filter(
      (q) => q.id === 'array.power_budget' || q.id === 'array.regulated_power_balance',
    );
    expect(result.checks.find((q) => q.id === 'array.tracker.grouping')?.truth).toBe('UNKNOWN');
    for (const q of checks)
      rows.push({
        scenario,
        id: q.id,
        result: q.truth,
        evidence: [q.cause, ...q.fact_ids],
        pv: {
          check: q,
          facts: f.catalog.flatMap((x) => x.engineering_profile!.source_specification!.facts),
        },
      });
    if (scenario === 'boundary') {
      expect(checks[0]?.inputs).toMatchObject({
        nominal_reference_power_w: 200,
        source_nominal_power_w: 200,
      });
      const old = evaluateFunctionalEngineering(
        { ...current, decision_basis: 'functional-decision-obligations.v2' },
        f.instances,
        f.catalog,
      );
      expect(old.checks.find((q) => q.id === 'array.power_budget')?.truth).toBe('UNKNOWN');
      delete u.output_power_w;
      const reduced = evaluateFunctionalEngineering(
        currentFunctionalRatingContext(f.context),
        f.instances,
        f.catalog,
      );
      expect(reduced.checks.find((q) => q.id === 'array.power_budget')?.truth).toBe('YES');
    }
    return checks;
  };
  const first = runPoint('boundary');
  for (const k of ['above', 'lost', 'class', 'series', 'loss', 'environment', 'wrong', 'voc'])
    runPoint(k);
  expect(runPoint('restored')).toEqual(first);
  recordProof(task, 'reference', rows);
});
