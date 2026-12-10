import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import data from '../../../data/rules/electrical-standards-registry.v1.json' with { type: 'json' };
import additions from '../../../data/rules/electrical-standards-registry.v2-additions.json' with { type: 'json' };
import fictional from '../../../data/rules/electrical-standards-registry.e8-fictional.json' with { type: 'json' };
import registrySchema from '../../../data/schemas/electrical-standards-registry.schema.json' with { type: 'json' };
import planSchema from '../../../data/schemas/electrical-standards-plan.schema.json' with { type: 'json' };
import { passportDigest } from './portable-json.js';
import { statusOf } from './nominal-domain-semantics.js';
import {
  coastGuardTable5,
  evaluateTable5Conductor,
  type TableConductor,
} from './conductor-ampacity.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import {
  matchingProjectPolicyApproval,
  type ProjectPolicyAuthority,
} from './project-policy-authority.js';
import type {
  Duty,
  ProjectDefaultPolicy,
  InstallationContext,
  SizingFactors,
  SizingTarget,
  StandardApplicability,
  StandardsCircuitScope,
  StandardsPlan,
  StandardsRegistry,
  StandardRuleEffect,
} from './standards-policy-contract.js';

export type * from './standards-policy-contract.js';

type Validator = ((value: unknown) => boolean) & { errors?: unknown };
const Ajv = Ajv2020 as unknown as new (options: object) => { compile(schema: unknown): Validator };
const ajv = new Ajv({ allErrors: true, strict: false, strictNumbers: true });
(addFormats as unknown as (instance: unknown) => void)(ajv);
const planShape = ajv.compile(planSchema);
const installationShape = ajv.compile(planSchema.properties.installation);
const defaultShape = ajv.compile({ $defs: planSchema.$defs, $ref: '#/$defs/projectDefault' });
const registryShape = ajv.compile(registrySchema);

function unique(values: readonly string[], scope: string) {
  if (new Set(values).size !== values.length) throw new TypeError(`Duplicate ${scope} identity`);
}

const ruleKey = (effect: StandardRuleEffect) =>
  effect.kind === 'load_multiplier' ? `${effect.kind}:${effect.target}` : effect.kind;

function assertRegistry(registry: StandardsRegistry) {
  if (!registryShape(registry))
    throw new TypeError(
      'Invalid electrical standards registry: ' + JSON.stringify(registryShape.errors),
    );
  const rules = registry.profiles.flatMap((p) => p.rules);
  unique(
    registry.profiles.map((p) => p.id),
    'standards profile',
  );
  unique(
    rules.map((r) => r.id),
    'standards rule',
  );
  for (const profile of registry.profiles) {
    for (const adoption of profile.adoptions ?? [])
      if (adoption.until && adoption.from >= adoption.until)
        throw new TypeError('Inverted adoption interval: ' + profile.id);
    for (const rule of profile.rules) {
      if (
        rule.effect.kind === 'demand_multiplier' &&
        (!rule.applicability.scopes?.length ||
          rule.applicability.scopes.some((scope) => scope !== 'feeder' && scope !== 'service'))
      )
        throw new TypeError('Demand multiplier requires a feeder or service scope: ' + rule.id);
      for (const prior of rule.replaces ?? []) {
        const replaced = rules.find((r) => r.id === prior);
        if (!replaced || prior === rule.id || ruleKey(replaced.effect) !== ruleKey(rule.effect))
          throw new TypeError(
            'Amendment must name an existing rule for the same calculation: ' + rule.id,
          );
      }
    }
  }
}

const freeze = (value: unknown) => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
};

const shippedRegistry = data as StandardsRegistry;
assertRegistry(shippedRegistry);
freeze(shippedRegistry);
// Keep released snapshots here when introducing a later version. Selection
// and replay address the version explicitly and never substitute a later one.
const newerRegistry: StandardsRegistry = {
  version: additions.version,
  profiles: [...shippedRegistry.profiles, ...(additions as StandardsRegistry).profiles],
};
assertRegistry(newerRegistry);
freeze(newerRegistry);
const fictionalRegistry = fictional as StandardsRegistry;
assertRegistry(fictionalRegistry);
freeze(fictionalRegistry);
const registries: readonly StandardsRegistry[] = [
  shippedRegistry,
  newerRegistry,
  fictionalRegistry,
];
export const electricalStandardsRegistry = shippedRegistry;

export function validateProjectDefault(policy: ProjectDefaultPolicy) {
  if (!defaultShape(policy))
    throw new TypeError('Invalid project default: ' + JSON.stringify(defaultShape.errors));
  unique(
    policy.scopes.map((s) => s.id),
    'project default scope',
  );
  if (
    (policy.portability &&
      [policy.installation.country, policy.installation.region, policy.installation.authority].some(
        Boolean,
      )) ||
    (policy.effective?.until && policy.effective.from >= policy.effective.until) ||
    policy.scopes.some((s) =>
      [s.context?.nominal_voltage_v, s.context?.ambient_c, s.context?.frequency_hz].some(
        (range) => range && range.min > range.max,
      ),
    )
  )
    throw new TypeError('Project default has contradictory scope or invalid applicability bounds');
}

export function validateProjectInstallation(installation: InstallationContext) {
  if (!installationShape(installation))
    throw new TypeError(
      'Invalid project installation: ' + JSON.stringify(installationShape.errors),
    );
}

export function projectInstallationScope(
  policy: ProjectDefaultPolicy,
  actual: InstallationContext | undefined,
) {
  if (!actual) return 'unresolved' as const;
  const defined = policy.installation;
  if (
    defined.class !== actual.class ||
    defined.assessment !== actual.assessment ||
    (policy.effective
      ? actual.date < policy.effective.from ||
        (policy.effective.until !== undefined && actual.date >= policy.effective.until)
      : actual.date !== defined.date)
  )
    return 'out_of_scope' as const;
  const dimensions = ['country', 'region', 'authority', 'construction_date', 'model_year'] as const;
  if (
    dimensions.some(
      (key) =>
        defined[key] !== undefined && actual[key] !== undefined && defined[key] !== actual[key],
    )
  )
    return 'out_of_scope' as const;
  return (!defined.country && policy.portability !== 'jurisdiction_independent') ||
    dimensions.some((key) => defined[key] !== undefined && actual[key] === undefined)
    ? ('unresolved' as const)
    : ('applicable' as const);
}

function projectCircuitScope(
  row: ProjectDefaultPolicy['scopes'][number],
  circuit: StandardsCircuitScope,
  authorized: (id: string) => boolean,
) {
  if ((row.scope && row.scope !== circuit.scope) || (row.domain && row.domain !== circuit.domain))
    return 'out_of_scope' as const;
  let missing = false;
  for (const key of ['nominal_voltage_v', 'ambient_c', 'frequency_hz'] as const) {
    const range = row.context?.[key];
    const value = circuit[key];
    if (!range) continue;
    if (value === undefined) missing = true;
    else if (value < range.min || value > range.max) return 'out_of_scope' as const;
  }
  if (row.context?.phases !== undefined) {
    if (circuit.phases === undefined) missing = true;
    else if (row.context.phases !== circuit.phases) return 'out_of_scope' as const;
  }
  for (const [id, expected] of Object.entries(row.context?.premises ?? {})) {
    const premise = circuit.premises?.find((p) => p.id === id && authorized(p.assumption_id));
    if (!premise) missing = true;
    else if (premise.value !== expected) return 'out_of_scope' as const;
  }
  return missing ? ('unresolved' as const) : ('applicable' as const);
}

type ProjectScopeRow = ProjectDefaultPolicy['scopes'][number];

/** A row displaces a fallback only if all its eligible circuits are also
 * eligible for the fallback. Incomparable overlaps need an owner decision. */
function containedIn(row: ProjectScopeRow, wider: ProjectScopeRow) {
  if ((wider.scope && wider.scope !== row.scope) || (wider.domain && wider.domain !== row.domain))
    return false;
  if (wider.context?.phases !== undefined && wider.context.phases !== row.context?.phases)
    return false;
  for (const key of ['nominal_voltage_v', 'ambient_c', 'frequency_hz'] as const) {
    const outer = wider.context?.[key];
    const inner = row.context?.[key];
    if (outer && (!inner || inner.min < outer.min || inner.max > outer.max)) return false;
  }
  return Object.entries(wider.context?.premises ?? {}).every(
    ([id, value]) => row.context?.premises?.[id] === value,
  );
}

export function resolveProjectDefault(
  policy: ProjectDefaultPolicy | undefined,
  circuit: StandardsCircuitScope,
  installation: InstallationContext | undefined,
  authority?: ProjectPolicyAuthority,
  authorized: (id: string) => boolean = () => false,
) {
  if (!policy) return undefined;
  validateProjectDefault(policy);
  const installation_scope = projectInstallationScope(policy, installation);
  const approval = matchingProjectPolicyApproval(policy, installation, authority);
  const rows = policy.scopes
    .map((row) => ({
      row,
      scope: projectCircuitScope(row, circuit, authorized),
    }))
    .filter((r) => r.scope !== 'out_of_scope');
  const options = rows.filter(
    ({ row }) =>
      !rows.some(({ row: narrower }) => containedIn(narrower, row) && !containedIn(row, narrower)),
  );
  const scope = options.length === 1 && options[0]!.scope === 'applicable' ? options[0]!.row : null;
  return {
    id: policy.id,
    version: policy.version,
    digest: passportDigest(policy),
    activation: policy.activation,
    scope,
    installation_scope,
    circuit_scope:
      options.length === 0
        ? ('out_of_scope' as const)
        : scope
          ? ('applicable' as const)
          : ('unresolved' as const),
    approval,
    conflict: options.length > 1,
    active: !!approval && installation_scope === 'applicable' && !!scope,
  };
}

export function validateStandardsPlan(plan: StandardsPlan) {
  if (!planShape(plan))
    throw new TypeError('Invalid electrical standards plan: ' + JSON.stringify(planShape.errors));
  unique(
    plan.circuits.map((c) => c.id),
    'standards circuit',
  );
  unique(
    plan.selections.map((s) => s.profile_id),
    'selected standards profile',
  );
  unique(
    (plan.project_minimums ?? []).map((p) => p.id),
    'project minimum',
  );
  unique(
    (plan.project_minimums ?? []).map((p) => [p.circuit_id, p.basis, p.target].join(':')),
    'project minimum scope',
  );
  unique(
    (plan.preferences ?? []).map((p) => p.circuit_id),
    'optional margin scope',
  );
  for (const circuit of plan.circuits)
    unique(
      (circuit.premises ?? []).map((p) => p.id),
      'installed standards premise',
    );
  for (const scoped of [...(plan.project_minimums ?? []), ...(plan.preferences ?? [])])
    if (!plan.circuits.some((c) => c.id === scoped.circuit_id))
      throw new TypeError(
        'A project minimum or margin requires an exact standards circuit identity',
      );
}

function match(
  limit: StandardApplicability,
  installation: InstallationContext,
  circuit: StandardsCircuitScope,
  authorized: (id: string) => boolean,
) {
  if (
    (limit.classes && !limit.classes.includes(installation.class)) ||
    (limit.assessments && !limit.assessments.includes(installation.assessment)) ||
    (limit.countries && installation.country && !limit.countries.includes(installation.country)) ||
    (limit.scopes && !limit.scopes.includes(circuit.scope)) ||
    (limit.domains && !limit.domains.includes(circuit.domain)) ||
    (circuit.phases !== undefined &&
      limit.phases !== undefined &&
      circuit.phases !== limit.phases) ||
    (circuit.nominal_voltage_v !== undefined &&
      ((limit.max_nominal_v !== undefined && circuit.nominal_voltage_v > limit.max_nominal_v) ||
        (limit.nominal_below_v !== undefined &&
          circuit.nominal_voltage_v >= limit.nominal_below_v)))
  )
    return 'out_of_scope' as const;
  let missing = !!(
    (limit.countries && !installation.country) ||
    (limit.phases !== undefined && circuit.phases === undefined) ||
    ((limit.max_nominal_v !== undefined || limit.nominal_below_v !== undefined) &&
      circuit.nominal_voltage_v === undefined)
  );
  for (const [ids, wanted] of [
    [limit.required_premises, true],
    [limit.excluded_premises, false],
  ] as const)
    for (const id of ids ?? []) {
      const premise = circuit.premises?.find((p) => p.id === id && authorized(p.assumption_id));
      if (premise && premise.value !== wanted) return 'out_of_scope' as const;
      missing ||= !premise;
    }
  return missing ? ('unresolved' as const) : ('applicable' as const);
}

/** Phase 4 retains the plan and suggests exact edition identities. Actual
 * circuits and authorized installed premises are independently resolved in Phase 3. */
export function suggestStandards(plan: StandardsPlan) {
  validateStandardsPlan(plan);
  const registry = registries.find((r) => r.version === plan.registry_version);
  return {
    registry_version: plan.registry_version,
    registry_digest: registry ? passportDigest(registry) : null,
    circuits: plan.circuits.map((circuit) => ({
      id: circuit.id,
      candidates: (registry?.profiles ?? [])
        .filter((p) => ['published', 'historical'].includes(p.lifecycle))
        .map((p) => ({
          id: p.id,
          edition: p.edition,
          scope: match(p.applicability, plan.installation, circuit, () => false),
        }))
        .filter((p) => p.scope !== 'out_of_scope'),
    })),
  };
}

export interface StandardsSizingInput {
  readonly circuit: StandardsCircuitScope;
  readonly cases:
    | readonly {
        readonly id: string;
        readonly loads: readonly { readonly current_a: number; readonly duty: Duty }[];
      }[]
    | null;
  readonly corrected_ampacity_a: number | null;
  readonly protected_ceiling_a: number | null;
  readonly selected_ocpd_a: number | null;
  readonly selected_ocpd_voltage_v: number | null;
  /** Physical line lead between the immediately supplying takeoff and the
   * exact protector. This is not a conductor temperature or circuit drop. */
  readonly measured_takeoff_length_m?: number;
  readonly code_conductors?: {
    readonly outgoing: readonly TableConductor[];
    readonly returns: readonly TableConductor[];
  };
  readonly terminal_limits_a?: readonly (number | null)[];
  readonly passive_limits_a?: readonly (number | null)[];
  readonly terminal_applicability?: 'not_applicable' | 'applicable' | 'unresolved';
  readonly passive_applicability?: 'not_applicable' | 'applicable' | 'unresolved';
  readonly known_corrected_ampacity_a?: number;
  readonly weakest_known_protected_limit_a?: number;
  /** Undefined preserves the v1 combined-rating input. Null withholds nominal. */
  readonly selected_nominal_ocpd_a?: number | null;
  readonly project_default?: ProjectDefaultPolicy;
  /** Without a standards plan, the draft's location is only a preview label. */
  readonly project_installation_unresolved?: true;
}

function factoredDemand(
  cases: StandardsSizingInput['cases'],
  factors: SizingFactors,
  diversity: number,
) {
  if (!cases?.length) return null;
  if (
    factors.continuous !== factors.noncontinuous &&
    cases.some((c) => c.loads.some((l) => l.duty === 'unknown'))
  )
    return null;
  return Math.max(
    ...cases.map(
      (c) =>
        diversity *
        c.loads.reduce(
          (sum, l) =>
            sum +
            l.current_a * factors[l.duty === 'noncontinuous' ? 'noncontinuous' : 'continuous'],
          0,
        ),
    ),
  );
}

export function evaluateStandardsSizing(
  plan: StandardsPlan,
  input: StandardsSizingInput,
  authorized: (id: string) => boolean,
  /** Explicit test/analysis input. Production resolves the sealed version. */
  independentRegistry?: StandardsRegistry,
  projectAuthority?: ProjectPolicyAuthority,
) {
  validateStandardsPlan(plan);
  if (independentRegistry) assertRegistry(independentRegistry);
  const registry = (independentRegistry ? [independentRegistry] : registries).find(
    (r) => r.version === plan.registry_version,
  );
  const circuit = input.circuit;
  const obligations = new Set<string>();
  const defaults = resolveProjectDefault(
    input.project_default,
    circuit,
    input.project_installation_unresolved ? undefined : plan.installation,
    projectAuthority,
    authorized,
  );
  const defaultScope = defaults?.active ? defaults.scope : null;
  if (defaults && !defaultScope)
    obligations.add(
      defaults.conflict ? 'project_default_scope_conflict' : 'project_default_unavailable',
    );
  if (!registry) obligations.add('unknown_registry_version');
  if (!plan.installation.country) obligations.add('jurisdiction_unresolved');
  const selected = plan.selections.map((choice) => {
    const profile = registry?.profiles.find((p) => p.id === choice.profile_id);
    const scope = profile
      ? match(profile.applicability, plan.installation, circuit, authorized)
      : 'unresolved';
    const adoption = profile?.adoptions?.find(
      (a) =>
        a.use === choice.use &&
        a.country === plan.installation.country &&
        (!a.region || a.region === plan.installation.region) &&
        (!a.authority || a.authority === plan.installation.authority) &&
        a.from <= plan.installation.date &&
        (!a.until || a.until > plan.installation.date),
    );
    const runnable =
      !!profile &&
      profile.lifecycle !== 'draft' &&
      ((choice.use === 'voluntary' && ['published', 'synthetic'].includes(profile.lifecycle)) ||
        !!adoption);
    if (scope !== 'out_of_scope' && (!runnable || scope === 'unresolved'))
      obligations.add(`profile_unresolved:${choice.profile_id}`);
    if (scope === 'applicable' && profile)
      profile.open_obligations.forEach((id) => obligations.add(`${profile.id}:${id}`));
    return { choice, profile, scope, adoption, runnable };
  });
  if (!selected.some((p) => p.runnable && p.scope === 'applicable'))
    obligations.add('governing_sizing_authority_unresolved');
  const screened = selected.flatMap((entry) => {
    if (!entry.profile || !entry.runnable || entry.scope !== 'applicable') return [];
    return entry.profile.rules.map((rule) => ({
      rule,
      profile: entry.profile!,
      adoption: entry.adoption,
      scope: match(rule.applicability, plan.installation, circuit, authorized),
    }));
  });
  const dispositions =
    plan.version === 'electrical-standards-plan.v2' ? new Map<string, string>() : undefined;
  const policies = [...new Set(screened.map((e) => ruleKey(e.rule.effect)))];
  const applied = policies.flatMap((key) => {
    const relevant = screened.filter(
      (e) => ruleKey(e.rule.effect) === key && e.scope !== 'out_of_scope',
    );
    // Voluntary guidance cannot displace an adopted requirement in the same
    // calculation. Alternate legal rules need an explicit replacement.
    const adopted = relevant.filter((e) => e.adoption);
    const candidates = adopted.length ? adopted : relevant;
    // Replacement only takes effect after the amendment itself is established.
    // A held amendment cannot deactivate the older verified rule silently.
    const survivors = candidates.filter(
      (c) =>
        !candidates.some((a) => a.scope === 'applicable' && a.rule.replaces?.includes(c.rule.id)),
    );
    const winner =
      survivors.length === 1 && survivors[0]!.scope === 'applicable' ? survivors[0] : undefined;
    if (dispositions) {
      const applicable = survivors.filter((row) => row.scope === 'applicable');
      for (const row of relevant) {
        dispositions.set(
          row.rule.id,
          !candidates.includes(row)
            ? 'adoption_precedence'
            : !survivors.includes(row)
              ? 'superseded'
              : row === winner
                ? 'applied'
                : row.scope === 'applicable' && applicable.length > 1
                  ? 'conflicting_applicable_requirements'
                  : 'unresolved',
        );
      }
    }
    if (winner) return [winner];
    if (candidates.length) obligations.add(`unresolved_rule_relationship:${key}`);
    return [];
  });
  const diversityRule = applied.find((a) => a.rule.effect.kind === 'demand_multiplier');
  const fraction =
    diversityRule?.rule.effect.kind === 'demand_multiplier'
      ? diversityRule.rule.effect.fraction
      : 1;
  const raw = factoredDemand(input.cases, { continuous: 1, noncontinuous: 1 }, 1);
  const diverse = factoredDemand(input.cases, { continuous: 1, noncontinuous: 1 }, fraction);
  const minimum = (target: SizingTarget) => {
    const rule = applied.find(
      (r) => r.rule.effect.kind === 'load_multiplier' && r.rule.effect.target === target,
    );
    const effect = rule?.rule.effect;
    const standards =
      effect?.kind === 'load_multiplier'
        ? factoredDemand(input.cases, effect.factors, fraction)
        : null;
    const project = (plan.project_minimums ?? []).filter(
      (p) =>
        p.target === target &&
        p.circuit_id === circuit.id &&
        (p.basis === 'project_requirement' || standards === null),
    );
    const projectRows = project.map((p) => ({
      ...p,
      required_a: authorized(p.assumption_id) ? factoredDemand(input.cases, p.factors, 1) : null,
    }));
    const declared = defaultScope?.[target];
    if (
      declared &&
      (declared.basis === 'project_requirement' ||
        (standards === null && !project.some((p) => p.basis === 'fallback')))
    )
      projectRows.push({
        id: defaultScope!.id,
        target,
        circuit_id: circuit.id,
        basis: declared.basis,
        factors: declared.factors,
        assumption_id:
          defaults!.activation.state === 'owner_authorized' ? defaults!.activation.decision_id : '',
        required_a: factoredDemand(input.cases, declared.factors, 1),
      });
    if ((rule && standards === null) || projectRows.some((p) => p.required_a === null))
      obligations.add(`missing_duty_or_project_basis:${target}`);
    if (!rule && !projectRows.some((p) => p.required_a !== null))
      obligations.add(`missing_sizing_minimum:${target}`);
    const values = [diverse, standards, ...projectRows.map((p) => p.required_a)].filter(
      (n): n is number => n !== null,
    );
    return {
      standards_a: standards,
      project: projectRows,
      minimum_a: values.length ? Math.max(...values) : null,
    };
  };
  const conductor = minimum('conductor'),
    ocpd = minimum('ocpd');
  const cap = applied.find((a) => a.rule.effect.kind === 'ocpd_max_reference');
  const capEffect = cap?.rule.effect;
  const outgoing =
    capEffect?.kind === 'ocpd_max_reference'
      ? (input.code_conductors?.outgoing ?? []).map((c) =>
          evaluateTable5Conductor(capEffect.basis_id, c, authorized),
        )
      : null;
  const returns =
    capEffect?.kind === 'ocpd_max_reference'
      ? (input.code_conductors?.returns ?? []).map((c) =>
          evaluateTable5Conductor(capEffect.basis_id, c, authorized),
        )
      : null;
  const tableResults = [...(outgoing ?? []), ...(returns ?? [])];
  const baseValues = (outgoing ?? []).flatMap((c) => (c.base_a === null ? [] : [c.base_a]));
  const correctedValues = tableResults.flatMap((c) =>
    c.corrected_a === null ? [] : [c.corrected_a],
  );
  const completeBase = !!outgoing?.length && outgoing.length === baseValues.length;
  const completeCorrected =
    !!outgoing?.length && !!returns?.length && tableResults.length === correctedValues.length;
  const knownBase = baseValues.length ? Math.min(...baseValues) : null;
  const knownCorrected = correctedValues.length ? Math.min(...correctedValues) : null;
  const knownRuleCeiling =
    capEffect?.kind === 'ocpd_max_reference' && knownBase !== null
      ? knownBase * capEffect.factor
      : null;
  const ruleCeiling = completeBase ? knownRuleCeiling : null;
  if (cap && ruleCeiling === null) obligations.add('missing_qualified_protection_reference');
  if (cap && !completeCorrected) obligations.add('missing_corrected_table_ampacity');
  const corrected =
    input.corrected_ampacity_a === null
      ? null
      : knownCorrected === null
        ? input.corrected_ampacity_a
        : Math.min(input.corrected_ampacity_a, knownCorrected);
  const ceiling =
    input.protected_ceiling_a === null
      ? null
      : Math.min(
          input.protected_ceiling_a,
          knownRuleCeiling ?? input.protected_ceiling_a,
          corrected ?? input.protected_ceiling_a,
        );
  const voltageRule = applied.some((a) => a.rule.effect.kind === 'ocpd_min_nominal_voltage');
  const ratedVoltageRequired = voltageRule ? (circuit.nominal_voltage_v ?? null) : null;
  if (voltageRule && ratedVoltageRequired === null)
    obligations.add('missing_nominal_voltage_for_device_rule');
  const compare = (actual: number | null, required: number | null): PassportStatus =>
    actual === null || required === null
      ? 'unresolved'
      : actual < required
        ? 'blocked'
        : 'satisfied';
  const nominal = input.selected_nominal_ocpd_a ?? input.selected_ocpd_a;
  const protectionFirst = defaultScope?.protection_first;
  const strictNominal = protectionFirst ? (input.selected_nominal_ocpd_a ?? null) : nominal;
  const margin = protectionFirst?.additional_margin;
  const marginTarget =
    margin && strictNominal !== null ? strictNominal * (1 + margin.fraction) : null;
  const knownConductorValues = [corrected, knownCorrected, input.known_corrected_ampacity_a].filter(
    (value): value is number => value != null,
  );
  const knownAmpacity = knownConductorValues.length ? Math.min(...knownConductorValues) : null;
  const checkConductor = (required: number | null, strict = false): PassportStatus =>
    required !== null &&
    knownAmpacity !== null &&
    (strict ? knownAmpacity <= required : knownAmpacity < required)
      ? 'blocked'
      : compare(corrected, required);
  const adjustedMinimum =
    defaultScope?.conductor_to_protector_factor !== undefined && nominal !== null
      ? Math.max(conductor.minimum_a ?? 0, nominal * defaultScope.conductor_to_protector_factor)
      : conductor.minimum_a;
  const floor = (
    limits: readonly (number | null)[] | undefined,
    required: number,
    applicability: StandardsSizingInput['terminal_applicability'],
  ): PassportStatus =>
    statusOf([
      ...(limits ?? []).map((v) => compare(v, required)),
      ...(!limits?.length || applicability === 'unresolved' ? ['unresolved' as const] : []),
    ]);
  const placementRule = applied.find((row) => row.rule.effect.kind === 'ocpd_max_takeoff_length')
    ?.rule.effect;
  const placement =
    placementRule?.kind === 'ocpd_max_takeoff_length'
      ? {
          actual_m: input.measured_takeoff_length_m ?? null,
          maximum_m: placementRule.maximum_m,
          status: compare(placementRule.maximum_m, input.measured_takeoff_length_m ?? null),
        }
      : undefined;
  const checks = {
    ...(placement ? { protector_placement: placement.status } : {}),
    conductor_ampacity: checkConductor(adjustedMinimum),
    ocpd_minimum: compare(nominal, ocpd.minimum_a),
    ocpd_upper_limit: statusOf([
      compare(input.protected_ceiling_a, nominal),
      ...(input.weakest_known_protected_limit_a === undefined
        ? []
        : [compare(input.weakest_known_protected_limit_a, nominal)]),
      ...(knownRuleCeiling === null ? [] : [compare(knownRuleCeiling, nominal)]),
      ...(knownCorrected === null ? [] : [compare(knownCorrected, nominal)]),
    ]),
    ...(protectionFirst ? { project_strict_conductor: checkConductor(strictNominal, true) } : {}),
    ...(margin?.kind === 'minimum'
      ? { project_conductor_margin: checkConductor(marginTarget) }
      : {}),
    ocpd_voltage: voltageRule
      ? compare(input.selected_ocpd_voltage_v, ratedVoltageRequired)
      : ('satisfied' as const),
    ...(cap
      ? {
          table_current_carry: compare(knownCorrected, raw),
          table_conductor_construction: statusOf(
            tableResults.map((r) => (r.status === 'out_of_scope' ? 'unresolved' : r.status)),
          ),
        }
      : {}),
    ...(defaultScope?.terminal_floor_a === undefined ||
    (input.terminal_applicability === 'not_applicable' && !input.terminal_limits_a?.length)
      ? {}
      : {
          project_terminal_floor: floor(
            input.terminal_limits_a,
            defaultScope.terminal_floor_a,
            input.terminal_applicability,
          ),
        }),
    ...(defaultScope?.passive_floor_a === undefined ||
    (input.passive_applicability === 'not_applicable' && !input.passive_limits_a?.length)
      ? {}
      : {
          project_passive_floor: floor(
            input.passive_limits_a,
            defaultScope.passive_floor_a,
            input.passive_applicability,
          ),
        }),
  };
  const pref =
    plan.preferences?.find((p) => p.circuit_id === circuit.id) ??
    (defaultScope?.preferred_headroom
      ? { circuit_id: circuit.id, ...defaultScope.preferred_headroom }
      : undefined);
  const basis = pref?.basis === 'selected_ocpd' ? nominal : adjustedMinimum;
  const preferred =
    pref && basis !== null && adjustedMinimum !== null
      ? Math.max(adjustedMinimum, basis * (1 + pref.fraction))
      : null;
  const arithmeticStatus = statusOf(Object.values(checks));
  return {
    status: statusOf([arithmeticStatus, obligations.size ? 'unresolved' : 'satisfied']),
    arithmetic_status: arithmeticStatus,
    compliance: 'not_assessed' as const,
    policy_version: plan.version,
    registry_version: plan.registry_version,
    registry_digest: registry ? passportDigest(registry) : null,
    installation: plan.installation,
    circuit,
    profiles: selected.map((p) => ({
      id: p.choice.profile_id,
      use: p.choice.use,
      scope: p.scope,
      edition: p.profile?.edition ?? null,
      source: p.profile?.source ?? null,
      adoption: p.adoption ?? null,
      lifecycle: p.profile?.lifecycle ?? null,
    })),
    screened_rules: screened.map((r) => ({ id: r.rule.id, scope: r.scope })),
    ...(dispositions
      ? {
          rule_dispositions: selected.flatMap((entry) =>
            (entry.profile?.rules ?? []).map((rule) => {
              const row = screened.find(({ rule: candidate }) => candidate === rule);
              // An authorized exclusion describes an exception only after
              // all independent physical applicability conditions match.
              const exception =
                row?.scope === 'out_of_scope' &&
                match(
                  { ...rule.applicability, excluded_premises: undefined },
                  plan.installation,
                  circuit,
                  authorized,
                ) === 'applicable'
                  ? (circuit.premises ?? []).filter(
                      (premise) =>
                        premise.value &&
                        rule.applicability.excluded_premises?.includes(premise.id) &&
                        authorized(premise.assumption_id),
                    )
                  : [];
              return {
                id: rule.id,
                profile_id: entry.choice.profile_id,
                edition: entry.profile!.edition,
                source: rule.source,
                adoption: entry.adoption ?? null,
                authority: entry.adoption
                  ? entry.choice.use
                  : entry.runnable
                    ? 'voluntary'
                    : 'unresolved',
                disposition: exception.length
                  ? 'exception_applies'
                  : (dispositions.get(rule.id) ??
                    (entry.scope === 'out_of_scope' || row?.scope === 'out_of_scope'
                      ? 'inapplicable'
                      : 'unresolved')),
                exception_premises: exception,
              };
            }),
          ),
        }
      : {}),
    applied_rules: applied.map((r) => ({
      id: r.rule.id,
      edition: r.profile.edition,
      source: r.rule.source,
      effect: r.rule.effect,
    })),
    raw_connected_demand_a: raw,
    design_demand_a: diverse,
    design_cases: input.cases,
    diversity: diversityRule
      ? {
          rule_id: diversityRule.rule.id,
          method: 'scope_load_multiplier',
          fraction,
          original_a: raw,
          diversified_a: diverse,
        }
      : null,
    conductor: { ...conductor, minimum_a: adjustedMinimum },
    ocpd,
    corrected_ampacity_a: corrected,
    protected_ceiling_a: ceiling,
    published_protection_reference:
      ruleCeiling === null ? null : { basis_id: coastGuardTable5.id, current_a: knownBase },
    ...(cap
      ? {
          table_ampacity: {
            table_id: coastGuardTable5.id,
            table_digest: passportDigest(coastGuardTable5),
            outgoing,
            returns,
          },
        }
      : {}),
    ...(defaults ? { project_default: defaults } : {}),
    rule_ocpd_ceiling_a: ruleCeiling,
    selected_ocpd_a: nominal,
    ...(protectionFirst
      ? {
          protection_first: {
            nominal_ocpd_a: strictNominal,
            corrected_ampacity_must_exceed_a: strictNominal,
            status: checkConductor(strictNominal, true),
            margin: margin
              ? { ...margin, target_a: marginTarget, status: checkConductor(marginTarget) }
              : null,
          },
        }
      : {}),
    ...(defaultScope?.terminal_floor_a !== undefined || defaultScope?.passive_floor_a !== undefined
      ? {
          project_floor_applicability: {
            terminal: input.terminal_applicability ?? 'unresolved',
            passive: input.passive_applicability ?? 'unresolved',
          },
        }
      : {}),
    required_ocpd_voltage_v: ratedVoltageRequired,
    preferred: pref
      ? {
          ...pref,
          basis_a: basis,
          target_corrected_ampacity_a: preferred,
          meets: preferred === null || corrected === null ? null : corrected >= preferred,
        }
      : null,
    checks,
    ...(placement ? { protector_placement: placement } : {}),
    obligations: [...obligations].sort(),
  };
}
