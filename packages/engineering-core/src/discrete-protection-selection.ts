import {
  validateComponentLibraryRecord,
  type ComponentLibraryRecord,
} from './component-library.js';
import { evaluateInstalledSystem } from './engineering-passport.js';
import type { evaluateStandardsSizing } from './standards-policy.js';
import type { ProjectPolicyAuthority } from './project-policy-authority.js';
import type { InstalledCircuitWitness } from './installed-circuit.js';
import { statusOf } from './nominal-domain-semantics.js';
import type {
  PassportStatus,
  WholeSystemEvaluationInput,
} from './engineering-passport-contracts.js';

export interface DiscreteCandidateResult {
  readonly id: string;
  readonly selected_rating_a: number | null;
  readonly continuous_required_a: number | null;
  readonly protected_ceiling_a: number | null;
  readonly fitted_status: PassportStatus;
}

export function rankDiscreteProtection(candidates: readonly DiscreteCandidateResult[]) {
  const options = candidates.map((candidate) => {
    const {
      selected_rating_a: rating,
      continuous_required_a: min,
      protected_ceiling_a: max,
    } = candidate;
    const reasons: string[] = [];
    if (rating !== null && min !== null && rating < min)
      reasons.push('below_continuous_requirement');
    if (rating !== null && max !== null && rating > max)
      reasons.push('above_weakest_protected_limit');
    if (candidate.fitted_status === 'blocked') reasons.push('failed_applicable_fitted_predicate');
    const status: PassportStatus = reasons.length
      ? 'blocked'
      : rating === null || min === null || max === null || candidate.fitted_status !== 'satisfied'
        ? 'unresolved'
        : 'satisfied';
    return { ...candidate, status, reasons };
  });
  const selected =
    options
      .filter((o) => o.status === 'satisfied')
      .sort(
        (a, b) =>
          a.selected_rating_a! - b.selected_rating_a! || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      )[0] ?? null;
  return {
    status: selected ? ('satisfied' as const) : ('unresolved' as const),
    selected,
    options,
    remedies: selected
      ? []
      : [
          'Reduce the maximum allowed demand with an established control.',
          'Review a conductor, terminal or passive-equipment alternative with a higher applicable limit.',
          'Evaluate a documented alternative protector and its applicable coordination.',
        ],
  };
}

export interface FittedProtectionOption {
  readonly id: string;
  readonly component_id: string;
  /** Replacing a holder requires the same exact installed holder instance. */
  readonly holder_component_id?: string;
}

export interface FittedConductorOption {
  readonly id: string;
  /** Exact forward/return legs and termination witnesses for the same route. */
  readonly runs: InstalledCircuitWitness['runs'];
}

interface ProtectionSelectionOptions {
  readonly projectPolicyAuthority?: ProjectPolicyAuthority;
  readonly conductor_options?: readonly FittedConductorOption[];
}

/** Reuse normal Phase 3 checks for each finite product option on the same
 * installed circuit, ports and assumptions. Output is an option for the scoped
 * protected branch, and reports the independent complete-zone status. */
export function evaluateDiscreteProtection(
  installation: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
  protectiveEdgeId: string,
  candidates: readonly FittedProtectionOption[],
  options: ProtectionSelectionOptions = {},
) {
  const topology = installation.architecture.power_topology;
  const circuit = topology.installed_circuits?.find(
    (c) => c.protective_edge_id === protectiveEdgeId,
  );
  const edge = topology.edges.find((e) => e.id === protectiveEdgeId);
  if (
    !circuit ||
    edge?.kind !== 'conductive' ||
    new Set(candidates.map((c) => c.id)).size !== candidates.length ||
    (options.conductor_options &&
      new Set(options.conductor_options.map((c) => c.id)).size !== options.conductor_options.length)
  )
    throw new TypeError(
      'Discrete protection needs one selected fitted edge and unique option identities.',
    );
  const pairs = candidates.flatMap((protector) =>
    (options.conductor_options ?? [undefined]).map((conductor) => ({
      protector,
      conductor,
      id: conductor ? JSON.stringify([protector.id, conductor.id]) : protector.id,
    })),
  );
  const evaluated = pairs.map(({ protector: option, conductor, id }) => {
    const device = catalog.find((r) => r.id === option.component_id);
    const holder =
      option.holder_component_id && catalog.find((r) => r.id === option.holder_component_id);
    const preflight = (fitted_status: PassportStatus, reason: string) => ({
      id,
      conductor_id: conductor?.id ?? null,
      component_id: option.component_id,
      holder_component_id: option.holder_component_id ?? null,
      fitted_status,
      selected_rating_a: null,
      continuous_required_a: null,
      protected_ceiling_a: null,
      corrected_ampacity_a: null,
      conductor_area_mm2: null,
      conductor_stage: 'unresolved' as const,
      protector_stage: 'unresolved' as const,
      conductor_runs: conductor?.runs ?? null,
      provisional_fit: false,
      standards: null,
      zone_status: 'unresolved' as const,
      reason,
      observed: [],
    });
    if (!device || (option.holder_component_id && (!holder || !circuit.holder)))
      return preflight('unresolved', 'Exact candidate record or fitted holder unavailable.');
    for (const [record, instance] of [
      [device, edge.instance_id],
      [holder, circuit.holder?.instance_id],
    ] as const) {
      if (!record) continue;
      const validated = validateComponentLibraryRecord(record);
      if (!validated.ok) return preflight('unresolved', validated.errors.join('; '));
      const missing = topology.bindings.filter(
        (b) => b.instance_id === instance && !record.ports?.some((p) => p.id === b.port_id),
      );
      if (missing.length)
        return preflight(
          'unresolved',
          'Proposed product needs its own mapping for the fitted terminals.',
        );
    }
    const input: WholeSystemEvaluationInput = {
      ...installation,
      architecture: {
        ...installation.architecture,
        ...(conductor
          ? {
              power_topology: {
                ...topology,
                installed_circuits: topology.installed_circuits!.map((branch) =>
                  branch === circuit ? { ...branch, runs: conductor.runs } : branch,
                ),
              },
            }
          : {}),
        installation: {
          ...installation.architecture.installation,
          component_instances: installation.architecture.installation.component_instances?.map(
            (i) =>
              i.id === edge.instance_id
                ? { ...i, component_id: option.component_id }
                : option.holder_component_id && i.id === circuit.holder?.instance_id
                  ? { ...i, component_id: option.holder_component_id }
                  : i,
          ),
        },
      },
    };
    const passport = evaluateInstalledSystem(
      input,
      catalog,
      undefined,
      options.projectPolicyAuthority,
    );
    const installed = passport.decisions.find((d) => d.id === `edge:${protectiveEdgeId}`);
    const sizing = passport.decisions.find((d) => d.id === `installed-sizing:${protectiveEdgeId}`);
    const standardsDecision = passport.decisions.find(
      (d) => d.id === `installed-standards:${protectiveEdgeId}`,
    );
    const standards = standardsDecision?.output as
      ReturnType<typeof evaluateStandardsSizing> | undefined;
    const zone = passport.decisions.find((d) => d.id === `installed-zone:${protectiveEdgeId}`);
    const demand = passport.decisions.find(
      (d) => d.id === `supply:${circuit.supply_id}:${protectiveEdgeId}:circuit-demand`,
    );
    const value = sizing?.output as
      | {
          selected_continuous_a: number | null;
          selected_nominal_a?: number;
          operating_status?: PassportStatus;
          requirements: {
            continuous_required_a: number | null;
            protected_ceiling_a: number | null;
          };
        }
      | undefined;
    const checks = [installed, sizing, demand].map((check) => check?.status ?? 'unresolved');
    const protectorChecks = passport.decisions.filter((d) =>
      [
        'device',
        'domain',
        'voltage',
        'continuous',
        'application',
        'ac-application',
        'breaker',
        'breaker-line-polarity',
        'interruption',
        'clearing',
        'overload',
        'inrush',
        'holder',
      ].some((key) => d.id === `circuit:${protectiveEdgeId}:${key}`),
    );
    const protectorStage = statusOf([
      ...protectorChecks.map((check) => check.status),
      demand?.status ?? 'unresolved',
      standards?.checks.ocpd_minimum ?? 'unresolved',
      ...(standards?.obligations.some(
        (id) =>
          id === 'missing_sizing_minimum:ocpd' ||
          id === 'missing_duty_or_project_basis:ocpd' ||
          id === 'unresolved_rule_relationship:load_multiplier:ocpd',
      )
        ? ['unresolved' as const]
        : []),
    ]);
    const tableLegs = [
      ...(standards?.table_ampacity?.outgoing ?? []),
      ...(standards?.table_ampacity?.returns ?? []),
    ];
    // Only chart-backed, exact fitted alternatives acquire a conductor
    // recommendation. The installed resistance and terminal witnesses still
    // run through Phase 3 on each pair.
    const chartQualified =
      !!conductor?.runs.length &&
      tableLegs.length === 2 * conductor.runs.length &&
      tableLegs.every((leg) => leg.status === 'satisfied');
    const conductorStage = statusOf([
      chartQualified ? 'satisfied' : 'unresolved',
      standards?.checks.conductor_ampacity ?? 'unresolved',
      standards?.checks.table_current_carry ?? 'unresolved',
      ...(standards?.checks.ocpd_upper_limit === 'blocked' ? ['blocked' as const] : []),
      ...(standards?.protection_first ? [standards.protection_first.status] : []),
      ...(standards?.protection_first?.margin?.kind === 'minimum'
        ? [standards.protection_first.margin.status]
        : []),
    ]);
    const zoneRequired = !!conductor || !!standards?.protection_first;
    const fitted_status: PassportStatus =
      checks.includes('blocked') || zone?.status === 'blocked'
        ? 'blocked'
        : checks.every((x) => x === 'satisfied') &&
            (!conductor || conductorStage === 'satisfied') &&
            (!zoneRequired || zone?.status === 'satisfied')
          ? 'satisfied'
          : 'unresolved';
    const lower = [value?.requirements.continuous_required_a, standards?.ocpd.minimum_a].filter(
      (n): n is number => n !== undefined && n !== null,
    );
    const provisional =
      standards?.status === 'unresolved' &&
      standards.arithmetic_status === 'satisfied' &&
      !standards.obligations.some((o) => o.startsWith('unresolved_rule_relationship:')) &&
      standards.ocpd.project.some((p) => p.basis === 'fallback' && p.required_a !== null) &&
      standards.conductor.project.some((p) => p.basis === 'fallback' && p.required_a !== null) &&
      installed?.status === 'satisfied' &&
      value?.operating_status === 'satisfied' &&
      demand?.status === 'satisfied' &&
      zone?.status !== 'blocked';
    return {
      id,
      conductor_id: conductor?.id ?? null,
      component_id: option.component_id,
      holder_component_id: option.holder_component_id ?? null,
      fitted_status,
      selected_rating_a: value?.selected_nominal_a ?? value?.selected_continuous_a ?? null,
      corrected_ampacity_a: standards?.corrected_ampacity_a ?? null,
      conductor_stage: conductorStage,
      protector_stage: protectorStage,
      conductor_area_mm2:
        conductor?.runs.reduce(
          (sum, run) => sum + run.outgoing.area_mm2 + (run.return_leg?.area_mm2 ?? 0),
          0,
        ) ?? null,
      conductor_runs: conductor?.runs ?? null,
      continuous_required_a: lower.length ? Math.max(...lower) : null,
      protected_ceiling_a:
        standards?.protected_ceiling_a ?? value?.requirements.protected_ceiling_a ?? null,
      provisional_fit: provisional,
      standards: standards ?? null,
      zone_status: zone?.status ?? 'unresolved',
      reason: 'Exact Phase 3 option evaluation. See independent protection-zone status.',
      observed: passport.decisions.filter(
        (d) =>
          d.id.startsWith(`circuit:${protectiveEdgeId}:`) ||
          [installed?.id, sizing?.id, zone?.id, demand?.id, standardsDecision?.id].includes(d.id),
      ),
    };
  });
  const ranking = rankDiscreteProtection(evaluated);
  const chooseFittedPair = (pool: typeof evaluated) =>
    pool.sort((a, b) => {
      const nominal = (a.selected_rating_a ?? Infinity) - (b.selected_rating_a ?? Infinity);
      const preference = (entry: (typeof pool)[number]) =>
        Number(
          entry.standards?.protection_first?.margin?.status === 'satisfied' ||
            entry.standards?.preferred?.meets === true,
        );
      return (
        nominal ||
        preference(b) - preference(a) ||
        (a.conductor_area_mm2 ?? Infinity) - (b.conductor_area_mm2 ?? Infinity) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      );
    })[0] ?? null;
  const conductorCandidate = options.conductor_options
    ? chooseFittedPair(
        evaluated.filter(
          (entry) =>
            entry.protector_stage === 'satisfied' &&
            entry.conductor_stage === 'satisfied' &&
            entry.fitted_status !== 'blocked',
        ),
      )
    : null;
  const provisional = rankDiscreteProtection(
    evaluated
      .filter((x) => x.provisional_fit)
      .map((x) => ({ ...x, fitted_status: 'satisfied' as const })),
  ).selected;
  return {
    ...ranking,
    scope: 'protected_branch_only' as const,
    standards_assessment:
      installation.requirements.standards_plan || installation.requirements.project_default_policy
        ? ('scoped_policy_only' as const)
        : ('not_assessed' as const),
    options: evaluated.map((x, i) => ({ ...x, ...ranking.options[i]! })),
    selected: options.conductor_options
      ? chooseFittedPair(evaluated.filter((entry, i) => ranking.options[i]?.status === 'satisfied'))
      : ranking.selected
        ? (evaluated.find((x) => x.id === ranking.selected!.id) ?? null)
        : null,
    ...(options.conductor_options ? { conductor_candidate: conductorCandidate } : {}),
    ...(installation.requirements.standards_plan || installation.requirements.project_default_policy
      ? {
          provisional_candidate: provisional
            ? (evaluated.find((x) => x.id === provisional.id) ?? null)
            : null,
        }
      : {}),
  };
}
