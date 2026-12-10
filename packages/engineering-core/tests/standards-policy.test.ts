import { describe, expect, it } from 'vitest';
import {
  electricalStandardsRegistry,
  evaluateStandardsSizing,
  resolveProjectDefault,
  suggestStandards,
} from '../src/standards-policy.js';
import type {
  StandardRule,
  StandardsCircuitScope,
  StandardsPlan,
  StandardsRegistry,
  StandardsSizingInput,
  ProjectDefaultPolicy,
} from '../src/standards-policy.js';
import { createProjectPolicyAuthority } from '../src/project-policy-authority.js';
import { passportDigest } from '../src/portable-json.js';
import { rankDiscreteProtection } from '../src/discrete-protection-selection.js';
import { captureEngineeringProof } from './fixtures/engineering-proof.js';

const synthetic = {
  url: 'https://example.test/synthetic-sizing',
  locator: 'Project-authored numerical regression rule',
};
const continuous = (
  id: string,
  target: 'conductor' | 'ocpd',
  multiplier: number,
): StandardRule => ({
  id,
  source: synthetic,
  applicability: { scopes: ['branch'] },
  effect: {
    kind: 'load_multiplier',
    target,
    factors: { continuous: multiplier, noncontinuous: 1 },
  },
});
const profile = (id: string, rules: StandardRule[], region?: string) => ({
  id,
  publisher: 'Synthetic validation only',
  document: id,
  edition: 'fixture-2026',
  lifecycle: 'synthetic' as const,
  source: synthetic,
  applicability: { classes: ['rv' as const] },
  rules,
  open_obligations: [],
  ...(region
    ? {
        adoptions: [
          { country: 'US', region, from: '2026-01-01', use: 'binding' as const, source: synthetic },
        ],
      }
    : {}),
});
const registry: StandardsRegistry = {
  version: 'synthetic.2026',
  profiles: [
    profile('control', [
      continuous('base-conductor', 'conductor', 1.25),
      continuous('base-ocpd', 'ocpd', 1.25),
    ]),
    profile('local', [{ ...continuous('local-ocpd', 'ocpd', 1.5), replaces: ['base-ocpd'] }], 'MA'),
    profile('overlap', [continuous('other-ocpd', 'ocpd', 1.2)]),
    profile('feeder-only', [
      {
        id: 'synthetic-feeder-diversity',
        source: synthetic,
        applicability: { scopes: ['feeder', 'service'] },
        effect: { kind: 'demand_multiplier', fraction: 0.75 },
      },
    ]),
  ],
};
const scope: StandardsSizingInput['circuit'] = {
  id: 'dc-house',
  scope: 'branch',
  domain: 'dc',
  nominal_voltage_v: 24,
};
const plan: StandardsPlan = {
  version: 'electrical-standards-plan.v1',
  registry_version: registry.version,
  installation: { class: 'rv', country: 'US', assessment: 'new', date: '2026-11-18' },
  circuits: [scope],
  selections: [{ profile_id: 'control', use: 'voluntary' }],
};
const authorize = (id: string) => id === 'reviewed-basis';
const testInput: StandardsSizingInput = {
  circuit: scope,
  cases: [{ id: 'enabled', loads: [{ current_a: 68, duty: 'continuous' }] }],
  corrected_ampacity_a: 70,
  protected_ceiling_a: 70,
  selected_ocpd_a: 70,
  selected_ocpd_voltage_v: 32,
};
const trusted = (policy: ProjectDefaultPolicy, installation = plan.installation) => {
  if (policy.activation.state !== 'owner_authorized')
    throw Error('Exact synthetic fixture required');
  return createProjectPolicyAuthority({
    deployment_id: 'fixture-isolated-owner',
    installation,
    approval: {
      policy_id: policy.id,
      version: policy.version,
      digest: passportDigest(policy),
      owner: policy.activation.owner,
      decision_id: policy.activation.decision_id,
    },
  });
};
const evaluate = (p = plan, input = testInput, authority?: ReturnType<typeof trusted>) =>
  evaluateStandardsSizing(p, input, authorize, registry, authority);
const strictPolicy: ProjectDefaultPolicy = {
  id: 'fixture-protection-first',
  version: '1',
  installation: { ...plan.installation, region: 'MA', authority: 'fixture-ahj' },
  effective: { from: '2026-11-01', until: '2026-12-01' },
  activation: { state: 'owner_authorized', owner: 'Synthetic owner', decision_id: 'synthetic-r1' },
  scopes: [
    {
      id: 'dc-branch',
      scope: 'branch',
      domain: 'dc',
      rationale: 'Exact synthetic ampacity and owner-authority boundaries',
      protection_first: { additional_margin: { fraction: 0.15, kind: 'preference' } },
      passive_floor_a: 95,
      terminal_floor_a: 95,
    },
  ],
};

describe('governing standards and policy sizing', () => {
  it('preserves the mandatory floor and a stronger independent owner minimum without multiplication', () => {
    const project_default: ProjectDefaultPolicy = {
      id: 'fixture',
      version: '1',
      installation: plan.installation,
      activation: {
        state: 'owner_authorized',
        owner: 'Synthetic project',
        decision_id: 'fixture-authorized',
      },
      scopes: [
        {
          id: 'all',
          rationale: 'Synthetic precedence',
          ocpd: { basis: 'fallback', factors: { continuous: 1.1, noncontinuous: 1 } },
          conductor: {
            basis: 'project_requirement',
            factors: { continuous: 1.5, noncontinuous: 1 },
          },
        },
      ],
    };
    const result = evaluate(plan, { ...testInput, project_default }, trusted(project_default));
    expect(result).toMatchObject({
      ocpd: { standards_a: 85, minimum_a: 85, project: [] },
      conductor: { standards_a: 85, minimum_a: 102 },
    });
  });

  it('requires the exact provisioned tuple and independently screens date and installation scope', () => {
    const installation = strictPolicy.installation;
    const authority = trusted(strictPolicy, installation);
    const resolve = (policy = strictPolicy, actual = installation, c = scope, grant = authority) =>
      resolveProjectDefault(policy, c, actual, grant, authorize);
    expect(resolve()).toMatchObject({ active: true, installation_scope: 'applicable' });
    expect(resolve(strictPolicy, installation, scope, structuredClone(authority))).toMatchObject({
      active: false,
      approval: null,
    });
    expect(resolve({ ...strictPolicy, version: '2' })).toMatchObject({
      active: false,
      approval: null,
    });
    const changed = {
      ...strictPolicy,
      scopes: [{ ...strictPolicy.scopes[0]!, terminal_floor_a: 80 }],
    };
    expect(resolve(changed)).toMatchObject({ active: false, approval: null });
    const draft = { ...strictPolicy, activation: { state: 'draft' as const } };
    expect(resolve(draft)).toMatchObject({ active: false, approval: null });
    for (const other of [
      { country: 'CA' },
      { region: 'ON' },
      { authority: 'other' },
      { assessment: 'existing' as const },
      { class: 'boat' as const },
      { date: '2026-12-01' },
    ]) {
      const actual = { ...installation, ...other };
      expect(resolve(strictPolicy, actual, scope, trusted(strictPolicy, actual))).toMatchObject({
        active: false,
        installation_scope: 'out_of_scope',
      });
    }
    const unknown = {
      class: 'rv' as const,
      assessment: 'new' as const,
      date: plan.installation.date,
    };
    expect(resolve(strictPolicy, unknown, scope, trusted(strictPolicy, unknown))).toMatchObject({
      active: false,
      installation_scope: 'unresolved',
    });
    const portable = {
      ...strictPolicy,
      installation: unknown,
      portability: 'jurisdiction_independent' as const,
    };
    const other = { ...unknown, country: 'CA' };
    expect(resolve(portable, other, scope, trusted(portable, other))).toMatchObject({
      active: true,
    });
    for (const c of [
      { ...scope, domain: 'ac' as const },
      { ...scope, scope: 'pv' as const },
    ])
      expect(resolve(strictPolicy, installation, c)).toMatchObject({
        active: false,
        circuit_scope: 'out_of_scope',
      });
  });

  it('requires exact electrical premises and reports conflicting applicable policy rows', () => {
    const actual = strictPolicy.installation;
    const row = {
      ...strictPolicy.scopes[0]!,
      context: {
        nominal_voltage_v: { min: 20, max: 30 },
        phases: 1,
        ambient_c: { min: 0, max: 40 },
        premises: { 'enclosed-installation': true },
      },
    };
    const policy = { ...strictPolicy, scopes: [row] };
    const circuit = {
      ...scope,
      phases: 1,
      ambient_c: 25,
      premises: [{ id: 'enclosed-installation', value: true, assumption_id: 'reviewed-basis' }],
    };
    expect(
      resolveProjectDefault(policy, circuit, actual, trusted(policy, actual), authorize)?.active,
    ).toBe(true);
    expect(
      resolveProjectDefault(policy, circuit, actual, trusted(policy, actual))?.circuit_scope,
    ).toBe('unresolved');
    const conflict = { ...policy, scopes: [row, { ...row, id: 'competing' }] };
    expect(
      resolveProjectDefault(conflict, circuit, actual, trusted(conflict, actual), authorize),
    ).toMatchObject({ active: false, conflict: true });
    const incomparable = {
      ...policy,
      scopes: [
        { id: 'branch-only', scope: 'branch' as const, rationale: 'Entire branch class' },
        {
          id: 'voltage-band',
          domain: 'dc' as const,
          context: row.context,
          rationale: 'All DC in voltage band',
        },
      ],
    };
    expect(
      resolveProjectDefault(
        incomparable,
        circuit,
        actual,
        trusted(incomparable, actual),
        authorize,
      ),
    ).toMatchObject({ active: false, conflict: true });
  });

  it('fails equality for strict nominal ampacity and evaluates a separate minimum or preference', () => {
    const p = { ...plan, installation: strictPolicy.installation };
    const assess = (amps: number, policy = strictPolicy) =>
      evaluate(
        p,
        {
          ...testInput,
          project_default: policy,
          corrected_ampacity_a: amps,
          protected_ceiling_a: amps,
          selected_ocpd_a: 90,
          selected_nominal_ocpd_a: 90,
        },
        trusted(policy, p.installation),
      );
    for (const ampacity of [51, 90]) {
      expect(assess(ampacity).checks.project_strict_conductor).toBe('blocked');
    }
    const preferred = assess(102);
    expect(preferred.protection_first).toMatchObject({
      nominal_ocpd_a: 90,
      status: 'satisfied',
      margin: { kind: 'preference', target_a: expect.closeTo(103.5), status: 'blocked' },
    });
    expect(preferred.checks.project_conductor_margin).toBeUndefined();
    const mandatory = {
      ...strictPolicy,
      scopes: [
        {
          ...strictPolicy.scopes[0]!,
          protection_first: { additional_margin: { fraction: 0.15, kind: 'minimum' as const } },
        },
      ],
    };
    expect(assess(102, mandatory).checks.project_conductor_margin).toBe('blocked');
    expect(assess(104, mandatory).checks.project_conductor_margin).toBe('satisfied');
    expect(
      evaluate(p, { ...testInput, project_default: strictPolicy }).protection_first,
    ).toBeUndefined();
    captureEngineeringProof('strict-protection-first-thresholds', {
      cases: [assess(51), assess(90), preferred, assess(102, mandatory), assess(104, mandatory)],
    });
  });

  it('distinguishes absent, missing, insufficient and sufficient passive and terminal evidence', () => {
    const p = { ...plan, installation: strictPolicy.installation };
    const assess = (inputs: Partial<StandardsSizingInput>) =>
      evaluate(
        p,
        {
          ...testInput,
          project_default: strictPolicy,
          ...inputs,
        },
        trusted(strictPolicy, p.installation),
      ).checks;
    expect(assess({})).toMatchObject({
      project_passive_floor: 'unresolved',
      project_terminal_floor: 'unresolved',
    });
    expect(
      assess({
        passive_limits_a: [null],
        passive_applicability: 'applicable',
        terminal_limits_a: [100],
        terminal_applicability: 'unresolved',
      }),
    ).toMatchObject({
      project_passive_floor: 'unresolved',
      project_terminal_floor: 'unresolved',
    });
    expect(assess({ passive_limits_a: [null, 94], terminal_limits_a: [95] })).toMatchObject({
      project_passive_floor: 'blocked',
      project_terminal_floor: 'satisfied',
    });
    expect(assess({ passive_limits_a: [100], terminal_limits_a: [null, 90] })).toMatchObject({
      project_passive_floor: 'satisfied',
      project_terminal_floor: 'blocked',
    });
    expect(
      assess({ passive_applicability: 'not_applicable' }).project_passive_floor,
    ).toBeUndefined();
  });
  it('derives 85 A from the explicitly synthetic 125% rule and refuses all candidates below 85 A or above 70 A', () => {
    const options = [60, 70, 80].map((rating) => {
      const result = evaluate(plan, { ...testInput, selected_ocpd_a: rating });
      expect(result).toMatchObject({
        raw_connected_demand_a: 68,
        status: 'blocked',
        compliance: 'not_assessed',
        conductor: { standards_a: 85, minimum_a: 85 },
        ocpd: { standards_a: 85, minimum_a: 85 },
        applied_rules: [
          { id: 'base-conductor', source: synthetic },
          { id: 'base-ocpd', source: synthetic },
        ],
      });
      return {
        id: String(rating),
        selected_rating_a: rating,
        continuous_required_a: result.ocpd.minimum_a,
        protected_ceiling_a: result.protected_ceiling_a,
        fitted_status: result.status,
        policy: result,
      };
    });
    const result = rankDiscreteProtection(options);
    expect(result.selected).toBe(null);
    expect(result.options.every((o) => o.status === 'blocked')).toBe(true);
    expect(evaluate(plan, { ...testInput, selected_ocpd_a: 90 }).checks.ocpd_upper_limit).toBe(
      'blocked',
    );
    captureEngineeringProof('synthetic-standards-85a', {
      scope: 'Explicit synthetic standard and candidate ratings',
      result,
    });
  });

  it('classifies mixed duty once per case, before selecting the controlling case', () => {
    const result = evaluate(plan, {
      ...testInput,
      cases: [
        {
          id: 'mixed',
          loads: [
            { current_a: 30, duty: 'continuous' },
            { current_a: 38, duty: 'noncontinuous' },
          ],
        },
      ],
    });
    expect(result.raw_connected_demand_a).toBe(68);
    expect(result.ocpd.standards_a).toBe(75.5);
    expect(
      evaluate(plan, {
        ...testInput,
        cases: [{ id: 'short', loads: [{ current_a: 68, duty: 'noncontinuous' }] }],
      }).ocpd.standards_a,
    ).toBe(68);
    expect(
      evaluate(plan, {
        ...testInput,
        cases: [{ id: 'held', loads: [{ current_a: 68, duty: 'unknown' }] }],
      }).ocpd.standards_a,
    ).toBe(null);
  });

  it('keeps independent optional corrected-ampacity headroom out of hard fitted eligibility', () => {
    const marginPlan: StandardsPlan = {
      ...plan,
      preferences: [{ circuit_id: scope.id, basis: 'selected_ocpd', fraction: 0.2 }],
    };
    const mandatory = evaluate(marginPlan, {
      ...testInput,
      selected_ocpd_a: 90,
      corrected_ampacity_a: 90,
      protected_ceiling_a: 90,
    });
    const preferred = evaluate(marginPlan, {
      ...testInput,
      selected_ocpd_a: 90,
      corrected_ampacity_a: 110,
      protected_ceiling_a: 110,
    });
    expect(mandatory).toMatchObject({
      status: 'satisfied',
      conductor: { minimum_a: 85 },
      preferred: { basis_a: 90, target_corrected_ampacity_a: 108, meets: false },
    });
    expect(preferred).toMatchObject({
      status: 'satisfied',
      ocpd: { minimum_a: 85 },
      preferred: { meets: true },
    });
    captureEngineeringProof('synthetic-90a-conductor-preference', { mandatory, preferred });
  });

  it('uses a project fallback only when a verified sizing rule is absent and preserves hard maxima', () => {
    const p: StandardsPlan = {
      ...plan,
      project_minimums: [
        {
          id: 'provisional',
          circuit_id: scope.id,
          target: 'ocpd',
          basis: 'fallback',
          assumption_id: 'reviewed-basis',
          factors: { continuous: 1.2, noncontinuous: 1 },
        },
      ],
    };
    expect(evaluate(p).ocpd.project).toEqual([]);
    const fallback = evaluate({ ...p, selections: [] }, { ...testInput, selected_ocpd_a: 82 });
    expect(fallback).toMatchObject({
      status: 'blocked',
      ocpd: { standards_a: null, minimum_a: 81.6 },
      compliance: 'not_assessed',
      checks: { ocpd_upper_limit: 'blocked' },
    });
    expect(fallback.obligations).toContain('governing_sizing_authority_unresolved');
  });

  it('applies exact jurisdictional amendments and holds unresolved overlaps', () => {
    const amended: StandardsPlan = {
      ...plan,
      installation: { ...plan.installation, region: 'MA' },
      selections: [...plan.selections, { profile_id: 'local', use: 'binding' }],
    };
    expect(evaluate(amended).ocpd.standards_a).toBe(102);
    const elsewhere = { ...amended, installation: { ...amended.installation, region: 'OR' } };
    expect(evaluate(elsewhere).ocpd.standards_a).toBe(85);
    const conflict = evaluate({
      ...plan,
      version: 'electrical-standards-plan.v2',
      selections: [...plan.selections, { profile_id: 'overlap', use: 'voluntary' }],
    });
    expect(conflict.obligations).toContain('unresolved_rule_relationship:load_multiplier:ocpd');
    expect(conflict.ocpd.standards_a).toBe(null);
    expect(conflict.rule_dispositions).toEqual(
      expect.arrayContaining(
        ['base-ocpd', 'other-ocpd'].map((id) =>
          expect.objectContaining({
            id,
            disposition: 'conflicting_applicable_requirements',
          }),
        ),
      ),
    );
    const advisory = evaluate({
      ...plan,
      selections: [...plan.selections, { profile_id: 'overlap', use: 'advisory' }],
    });
    expect(advisory.ocpd.standards_a).toBe(85);
  });

  it('limits demand diversity to feeder or service design without reducing a downstream branch', () => {
    const p: StandardsPlan = {
      ...plan,
      selections: [{ profile_id: 'feeder-only', use: 'voluntary' }],
    };
    const feeder = evaluate(p, { ...testInput, circuit: { ...scope, scope: 'feeder' } });
    const branch = evaluate(p);
    expect(feeder).toMatchObject({
      raw_connected_demand_a: 68,
      design_demand_a: 51,
      diversity: { rule_id: 'synthetic-feeder-diversity', original_a: 68, diversified_a: 51 },
    });
    expect(branch).toMatchObject({ design_demand_a: 68, diversity: null });
  });
});

const realPlan: StandardsPlan = { ...plan, registry_version: electricalStandardsRegistry.version };
const real = (p: StandardsPlan, input = testInput) => evaluateStandardsSizing(p, input, authorize);

describe('recorded editions and real sourced scope', () => {
  it('holds unknown registry snapshots and rejects unqualified rule data', () => {
    const missing = { ...realPlan, registry_version: 'unavailable.1999' };
    expect(real(missing)).toMatchObject({
      registry_version: 'unavailable.1999',
      registry_digest: null,
      status: 'unresolved',
      applied_rules: [],
      obligations: expect.arrayContaining(['unknown_registry_version']),
    });
    const invalid = {
      ...registry,
      profiles: [
        profile('invalid', [
          {
            id: 'branch-diversity',
            source: synthetic,
            applicability: { scopes: ['branch'] },
            effect: { kind: 'demand_multiplier', fraction: 0.5 },
          },
        ]),
      ],
    };
    expect(() => evaluateStandardsSizing(plan, testInput, authorize, invalid)).toThrow(
      /feeder or service/,
    );
  });
  it('suggests separate RV AC and DC editions and leaves the governing jurisdiction open', () => {
    const ac = {
      id: 'shore',
      scope: 'shore' as const,
      domain: 'ac' as const,
      nominal_voltage_v: 120,
      phases: 1,
    };
    const p: StandardsPlan = {
      ...realPlan,
      circuits: [scope, ac],
      selections: [
        { profile_id: 'rvia-dc-2025', use: 'voluntary' },
        { profile_id: 'nfpa-70-2026', use: 'binding' },
      ],
    };
    const suggestion = suggestStandards(p);
    expect(suggestion.circuits[0]?.candidates.map((c) => c.id)).toContain('rvia-dc-2025');
    expect(suggestion.circuits[1]?.candidates.map((c) => c.id)).not.toContain('rvia-dc-2025');
    expect(real(p).profiles).toMatchObject([
      { scope: 'applicable', edition: '2025' },
      { adoption: null, edition: '2026' },
    ]);
    expect(real(p).obligations).toContain('rvia-dc-2025:normative_sizing_requirements_unqualified');
    expect(
      real({ ...p, installation: { class: 'rv', assessment: 'existing', date: '2026-11-18' } })
        .obligations,
    ).toContain('jurisdiction_unresolved');
  });

  it('distinguishes habitation, transportable-unit and unresolved IEC applicability', () => {
    const reviewed = (id: string, value: boolean) => ({
      id,
      value,
      assumption_id: 'reviewed-basis',
    });
    const profiles = [
      { profile_id: 'iec-60364-7-717-2026', use: 'voluntary' as const },
      { profile_id: 'iec-60364-7-721-2017', use: 'voluntary' as const },
    ];
    const assess = (
      installationClass: StandardsPlan['installation']['class'],
      premises: NonNullable<StandardsCircuitScope['premises']>,
    ) =>
      evaluateStandardsSizing(
        {
          ...plan,
          registry_version: 'expedition-2026-12-09.v2',
          installation: { ...plan.installation, class: installationClass },
          selections: profiles,
          circuits: [{ ...scope, premises }],
        },
        { ...testInput, circuit: { ...scope, premises } },
        authorize,
      );
    expect(assess('rv', [reviewed('caravan_habitation', true)])).toMatchObject({
      profiles: [{ scope: 'out_of_scope' }, { scope: 'applicable' }],
      applied_rules: [],
    });
    const transportable = [
      'generating_set',
      'pleasure_craft',
      'caravan_habitation',
      'automotive_purpose_circuit',
    ].map((id) => reviewed(id, false));
    expect(assess('mobile_transportable_unit', transportable)).toMatchObject({
      profiles: [{ scope: 'applicable' }, { scope: 'out_of_scope' }],
      obligations: expect.arrayContaining(['iec-60364-7-717-2026:national_adoption_unqualified']),
      applied_rules: [],
    });
    expect(assess('mobile_transportable_unit', transportable.slice(0, -1))).toMatchObject({
      profiles: [{ scope: 'unresolved' }, { scope: 'out_of_scope' }],
      applied_rules: [],
    });
  });

  it('preserves national adoption dates and historical editions', () => {
    const ma: StandardsPlan = {
      ...realPlan,
      installation: {
        class: 'building',
        country: 'US',
        region: 'MA',
        assessment: 'new',
        date: '2026-04-24',
      },
      selections: [
        { profile_id: 'ma-527-cmr-12-2026', use: 'binding' },
        { profile_id: 'nfpa-70-2023', use: 'unknown' },
        { profile_id: 'iec-60364-4-43-2023', use: 'incorporated' },
      ],
    };
    expect(real(ma).profiles).toMatchObject([
      { adoption: { from: '2026-04-24', region: 'MA' } },
      { edition: '2023', lifecycle: 'historical' },
      { adoption: null, edition: '2023' },
    ]);
    expect(
      real({ ...ma, installation: { ...ma.installation, date: '2026-04-23' } }).profiles[0]
        ?.adoption,
    ).toBe(null);
    expect(
      real({ ...ma, installation: { ...ma.installation, region: 'OR' } }).profiles[0]?.adoption,
    ).toBe(null);
  });

  it('keeps marine publications and draft alternatives out of fixed-building authority', () => {
    const p: StandardsPlan = {
      ...realPlan,
      installation: { ...plan.installation, class: 'boat' },
      selections: [
        { profile_id: 'abyc-e11-2025', use: 'voluntary' },
        { profile_id: 'iso-13297-1-dis', use: 'binding' },
      ],
    };
    expect(real(p).profiles).toMatchObject([
      { scope: 'applicable', use: 'voluntary' },
      { scope: 'applicable', lifecycle: 'draft', adoption: null },
    ]);
    expect(real(p).applied_rules).toEqual([]);
    expect(
      real({ ...p, installation: { ...p.installation, class: 'building' } }).profiles.every(
        (e) => e.scope === 'out_of_scope',
      ),
    ).toBe(true);
  });

  it('executes the sourced CFR current cap and voltage minimum only within the verified premises', () => {
    const required = [
      'covered_boat_manufacturing_scope',
      'inboard_gasoline_engine',
      'permanently_installed_circuit',
      'ordinary_ungrounded_conductor',
    ];
    const excluded = [
      'current_limiting_resistance_conductor',
      'secondary_ignition_conductor',
      'short_appliance_pigtail',
      'cranking_motor_supply',
    ];
    const circuit = {
      ...scope,
      premises: [...required, ...excluded].map((id) => ({
        id,
        value: required.includes(id),
        assumption_id: 'reviewed-basis',
      })),
    };
    const boat: StandardsPlan = {
      ...realPlan,
      installation: { ...plan.installation, class: 'boat' },
      circuits: [circuit],
      selections: [{ profile_id: 'us-33cfr-183-i-2025', use: 'binding' }],
    };
    const input: StandardsSizingInput = {
      ...testInput,
      circuit,
      selected_ocpd_a: 16,
      selected_ocpd_voltage_v: 23,
      code_conductors: {
        outgoing: [
          {
            id: 'feed',
            material: 'copper',
            witness: {
              assumption_id: 'reviewed-basis',
              awg: '18',
              insulation_temperature_c: 60,
              stranded: true,
              engine_space: false,
              routing: 'multiconductor_sheath',
              exposed_extension_in: 3,
              section_425: 'applies',
            },
          },
        ],
        returns: [
          {
            id: 'return',
            material: 'copper',
            witness: {
              assumption_id: 'reviewed-basis',
              awg: '18',
              insulation_temperature_c: 60,
              stranded: true,
              engine_space: false,
              routing: 'multiconductor_sheath',
              exposed_extension_in: 3,
              section_425: 'applies',
            },
          },
        ],
      },
    };
    const result = real(boat, input);
    expect(result).toMatchObject({
      rule_ocpd_ceiling_a: 15,
      required_ocpd_voltage_v: 24,
      status: 'blocked',
      checks: { ocpd_upper_limit: 'blocked', ocpd_voltage: 'blocked' },
    });
    expect(
      real(boat, { ...input, selected_ocpd_a: null, corrected_ampacity_a: null }).checks,
    ).toMatchObject({ table_current_carry: 'blocked' });
    const engineSpace = {
      id: 'engine-space',
      material: 'copper',
      witness: {
        assumption_id: 'reviewed-basis',
        awg: '10',
        insulation_temperature_c: 105,
        stranded: true,
        engine_space: true,
        routing: 'separate' as const,
        section_425: 'applies' as const,
      },
    };
    const atTableLimit = (amps: number) =>
      real(boat, {
        ...input,
        cases: [{ id: 'sustained', loads: [{ current_a: amps, duty: 'continuous' }] }],
        code_conductors: { outgoing: [engineSpace], returns: [engineSpace] },
      });
    expect(atTableLimit(51).checks.table_current_carry).toBe('satisfied');
    expect(atTableLimit(51.1).checks.table_current_carry).toBe('blocked');
    expect(result.applied_rules.map((a) => a.id)).toEqual([
      'us-183-455-c1-low-voltage-cap',
      'us-183-455-d-protector-voltage',
    ]);
    expect(
      real(boat, {
        ...input,
        code_conductors: undefined,
      }).rule_ocpd_ceiling_a,
    ).toBeNull();
    expect(
      real(boat, {
        ...input,
        code_conductors: {
          ...input.code_conductors!,
          outgoing: [
            ...input.code_conductors!.outgoing,
            {
              id: 'large',
              material: 'copper',
              witness: {
                assumption_id: 'reviewed-basis',
                awg: '10',
                insulation_temperature_c: 105,
                stranded: true,
                engine_space: true,
                routing: 'separate',
                section_425: 'applies',
              },
            },
          ],
        },
      }),
    ).toMatchObject({ rule_ocpd_ceiling_a: 15, corrected_ampacity_a: 10, protected_ceiling_a: 10 });
    expect(
      real(boat, {
        ...input,
        cases: [{ id: 'branch', loads: [{ current_a: 8, duty: 'continuous' }] }],
        selected_ocpd_a: 10,
        selected_ocpd_voltage_v: 28,
      }).status,
    ).toBe('unresolved');
    expect(
      real(boat, { ...input, circuit: { ...circuit, nominal_voltage_v: 50 } }).applied_rules,
    ).toEqual([]);
    const excepted = {
      ...circuit,
      premises: circuit.premises.map((p) =>
        p.id === 'short_appliance_pigtail' ? { ...p, value: true } : p,
      ),
    };
    expect(real(boat, { ...input, circuit: excepted }).applied_rules).toEqual([]);
    const unverified = {
      ...circuit,
      premises: circuit.premises.filter((p) => p.id !== 'short_appliance_pigtail'),
    };
    expect(real(boat, { ...input, circuit: unverified }).applied_rules).toEqual([]);
    captureEngineeringProof('federal-boat-clause-checks', {
      result,
      excepted: real(boat, { ...input, circuit: excepted }),
      scope:
        'Synthetic installation. Scope and electrical clause formulas verified against the annual 33 CFR edition.',
    });
  });
});
