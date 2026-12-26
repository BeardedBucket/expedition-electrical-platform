import { evaluateProductWitness } from './product-binding-evaluation.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { ProductSelectionResult } from './product-selection-contracts.js';
import { bindProductSelection } from './product-selection-handoff.js';
import type { SelectedRoleBinding } from './product-selection-handoff.js';
import {
  currentPublishedRatingInput,
  evaluateInstalledSnapshot,
} from './whole-system-evaluator.js';
import { currentCoincidentDcInput } from './operating-point-contract.js';
import { currentTerminalRatingInput } from './terminal-rating-applicability.js';
import { passportDigest, serializePassportValue } from './portable-json.js';
import type {
  DeferredCandidate,
  RecommendationInput,
  RecommendationPolicy,
  RecommendationResult,
  SystemOptionChoice,
  SelectionOptionSource,
} from './recommendation-contracts.js';

export const stableCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const canonicalChoice = (choice: SystemOptionChoice): SystemOptionChoice => ({
  ...choice,
  bindings: [...choice.bindings].sort((a, b) => stableCompare(a.role_id, b.role_id)),
});

/** Construction has no access to preferences or commercial facts. All retained exact
 * nonblocked witnesses participate; symbolic/null candidates are retained separately.
 * BigInt preflight counts avoid overflow, and bounds report before any Cartesian allocation.
 * Complete means complete over supplied Phase 5 alternatives, not all possible designs.
 */
export const constructSystemChoices = (
  sources: readonly SelectionOptionSource[],
  request: RecommendationInput['construction'],
  policy: RecommendationPolicy,
) => enumerateChoices(sources, request, policy);

// Proposed designs retain exact structural witnesses, including those held
// for authority. Ordinary recommendation snapshots keep their original option
// space. Neither path mutates selection results or manufactures a witness.
export function constructLogicalChoices(
  selection: ProductSelectionResult,
  policy: RecommendationPolicy,
) {
  const roles: { role_id: string; bindings: SelectedRoleBinding[] }[] = selection.roles.map(
    (r) => ({ role_id: r.role.id, bindings: [] }),
  );
  const rejected: { binding: SelectedRoleBinding; constraints: string[] }[] = [];
  const result = enumerateChoices([{ selection, handoff: {} }], { mode: 'automatic' }, policy, {
    roles,
    rejected,
  });
  return { ...result, roles, rejected };
}

// Older single-function batteries can declare the energy-storage function
// and the one charge/discharge interface separately. That is a unique logical
// proposal, never a retrofit to the product or a change to Phase 5 eligibility.
export function singleStorageInterface(record: ComponentLibraryRecord) {
  const port = record.ports?.[0];
  const capability = record.capabilities?.[0];
  return record.product_role === 'battery' &&
    !!record.model &&
    !!record.battery &&
    (record.conditional_engineering === undefined ||
      (record.conditional_engineering.kind === 'battery_bank' &&
        record.conditional_engineering.model === (record.part_number ?? record.model))) &&
    record.ports?.length === 1 &&
    port?.domain === 'dc' &&
    port.direction === 'bidirectional' &&
    !record.power_paths?.length &&
    record.capabilities?.length === 1 &&
    capability?.type === 'energy_storage' &&
    !record.unsupported_capabilities?.includes('energy_storage') &&
    capability.port_ids === undefined
    ? port.id
    : undefined;
}
const enumerateChoices = (
  sources: readonly SelectionOptionSource[],
  request: RecommendationInput['construction'],
  policy: RecommendationPolicy,
  logical?: {
    roles: { role_id: string; bindings: SelectedRoleBinding[] }[];
    rejected: { binding: SelectedRoleBinding; constraints: string[] }[];
  },
): {
  choices: SystemOptionChoice[];
  deferred: DeferredCandidate[];
  construction: RecommendationResult['construction'];
} => {
  const deferred: DeferredCandidate[] = [];
  const spaces = sources.map(({ selection }) => ({
    selection_digest: selection.result_digest,
    roles: selection.roles.map((role) => {
      const choices: SelectedRoleBinding[] = [];
      for (const candidate of role.candidates) {
        if (candidate.assembly_generation === 'unresolved') {
          deferred.push({
            selection_digest: selection.result_digest,
            role_id: role.role.id,
            candidate,
            binding_id: null,
            reasons: ['assembly_reduction_unresolved'],
            phase5_reasons: candidate.reasons,
          });
        }
        for (const binding of candidate.bindings) {
          if (binding.status === 'BLOCKED') continue;
          const missingRecord = !selection.input.corpus.some(
            (c) => c.id === candidate.component_id,
          );
          const missingIdentity = [
            ...Object.values(binding.witness.interfaces),
            ...Object.values(binding.witness.paths),
          ].some((id) => id === null);
          if (missingRecord || missingIdentity) {
            deferred.push({
              selection_digest: selection.result_digest,
              role_id: role.role.id,
              candidate,
              binding_id: binding.id,
              reasons: [
                ...(missingRecord ? ['fixed_component_record_missing' as const] : []),
                ...(missingIdentity ? ['exact_witness_identity_missing' as const] : []),
              ],
              phase5_reasons: [
                ...new Set([
                  ...binding.gates.filter((g) => g.truth !== 'YES').map((g) => g.reason),
                  ...binding.assembly_gates.filter((g) => g.truth !== 'YES').map((g) => g.reason),
                  ...(role.upstream_unresolved.length
                    ? ['upstream_requirement_unresolved' as const]
                    : []),
                ]),
              ].sort(),
            });
            continue;
          }
          if (logical) {
            const architecture = selection.input.generation.candidates.find(
              (a) => a.id === selection.input.candidate_id,
            )!;
            const component = selection.input.corpus.find((c) => c.id === candidate.component_id)!;
            const constraints: string[] = [];
            evaluateProductWitness(
              architecture,
              role.role,
              component,
              binding.witness,
              candidate.assembly,
              undefined,
              undefined,
              selection.input.corpus,
              true,
              false,
              (c, matches) => {
                if (
                  matches === undefined &&
                  role.role.function === 'storage' &&
                  c.kind === 'capability' &&
                  c.capability === 'energy_storage' &&
                  singleStorageInterface(component) &&
                  Object.values(binding.witness.interfaces).every(
                    (p) => p === singleStorageInterface(component),
                  )
                )
                  return;
                if (matches !== true) constraints.push(c.id);
              },
            );
            if (constraints.length) {
              logical.rejected.push({
                binding: {
                  role_id: role.role.id,
                  component_id: component.id,
                  binding_id: binding.id,
                },
                constraints,
              });
              continue;
            }
          }
          choices.push({
            role_id: role.role.id,
            component_id: candidate.component_id,
            binding_id: binding.id,
            ...(candidate.assembly ? { assembly: candidate.assembly } : {}),
          });
        }
      }
      if (logical) logical.roles.find((r) => r.role_id === role.role.id)!.bindings = choices;
      return { role_id: role.role.id, choices };
    }),
  }));
  const roleCounts = spaces.flatMap((s) =>
    s.roles.map((r) => ({
      selection_digest: s.selection_digest,
      role_id: r.role_id,
      count: r.choices.length,
    })),
  );
  const count =
    request.mode === 'explicit'
      ? BigInt(request.choices.length)
      : spaces.reduce(
          (sum, s) => sum + s.roles.reduce((n, r) => n * BigInt(r.choices.length), 1n),
          0n,
        );
  // Across-class counts can be lower after Phase 3. This conservative preflight
  // bounds every possible pair before evaluation instead of preference-based pruning.
  const pairs = (count * (count - 1n)) / 2n;
  const exceeds =
    count > BigInt(policy.bounds.max_options) ||
    pairs > BigInt(policy.bounds.max_pairwise_comparisons);
  const construction: RecommendationResult['construction'] = {
    status: exceeds ? 'option_space_bound_exceeded' : 'complete',
    scope: request.mode === 'automatic' ? 'retained_exact_phase5_bindings' : 'explicit_choice_set',
    option_count: count.toString(),
    bound: policy.bounds.max_options,
    pairwise_bound: policy.bounds.max_pairwise_comparisons,
    role_choice_counts: roleCounts,
  };
  if (exceeds) {
    if (request.mode === 'explicit')
      throw new TypeError(
        'Explicit option set exceeds construction/pairwise bound; nothing was truncated.',
      );
    return { choices: [], deferred, construction };
  }
  const choices: SystemOptionChoice[] = [];
  if (request.mode === 'explicit') choices.push(...request.choices.map(canonicalChoice));
  else
    for (const space of spaces) {
      // A later empty role makes the entire product empty. Detect it before earlier
      // roles can allocate a large prefix whose final mathematical count is zero.
      if (space.roles.some((r) => r.choices.length === 0)) continue;
      // Iterative product avoids recursion depth depending on Phase 4 role count.
      let combinations: SelectedRoleBinding[][] = [[]];
      for (const role of space.roles)
        combinations = combinations.flatMap((c) => role.choices.map((b) => [...c, b]));
      choices.push(
        ...combinations.map((bindings) =>
          canonicalChoice({ selection_digest: space.selection_digest, bindings }),
        ),
      );
    }
  const identities = choices.map(serializePassportValue);
  if (new Set(identities).size !== choices.length)
    throw new TypeError('Duplicate exact system choice.');
  choices.sort((a, b) => stableCompare(serializePassportValue(a), serializePassportValue(b)));
  return { choices, deferred, construction };
};

export const materializeSystemOption = (
  source: SelectionOptionSource,
  choice: SystemOptionChoice,
  currentCoincidentDc: boolean,
  currentRatingApplicability: boolean,
  currentTerminalRatings: boolean,
  currentRatingDuty: import('./functional-engineering-evaluation.js').FunctionalDutyAdmission,
) => {
  const bound = bindProductSelection(
    source.selection,
    choice.bindings,
    source.handoff,
    currentTerminalRatings,
  );
  const { handoff } = source;
  const { installation, power_topology: topology } = bound.input.architecture;
  const instances = new Set(installation.component_instances?.map((instance) => instance.id));
  const requireOwner = (id: string) => {
    if (!instances.has(id))
      throw new TypeError('Exact recommendation handoff has a foreign instance: ' + id);
  };
  for (const use of handoff.functional_engineering?.uses ?? []) {
    requireOwner(use.instance_id);
    if (
      use.power_path_id !== undefined &&
      !topology.edges.some(
        (edge) =>
          edge.kind === 'power_path' &&
          edge.instance_id === use.instance_id &&
          edge.power_path_id === use.power_path_id,
      )
    )
      throw new TypeError(
        'Exact recommendation handoff names a foreign selected power path: ' + use.power_path_id,
      );
  }
  for (const use of handoff.installed_operating?.uses ?? []) requireOwner(use.instance_id);
  if (handoff.installed_pv) {
    requireOwner(handoff.installed_pv.controller_instance_id);
    const controller = installation.component_instances?.find(
      (instance) => instance.id === handoff.installed_pv?.controller_instance_id,
    );
    if (controller?.component_id !== handoff.installed_pv.pv.controller_id)
      throw new TypeError('PV handoff controller conflicts with the exact selected record.');
  }
  const input = currentCoincidentDc ? currentCoincidentDcInput(bound.input) : bound.input;
  const rated = currentRatingApplicability
    ? currentPublishedRatingInput(input, bound.catalog, currentRatingDuty)
    : input;
  const passport = evaluateInstalledSnapshot(
    currentTerminalRatings ? currentTerminalRatingInput(rated, bound.catalog) : rated,
    bound.catalog,
  );
  const identity = { choice, passport_digest: passport.passport_digest };
  return {
    id: `system-option.${passportDigest(identity).slice(7)}`,
    choice,
    passport,
    engineering_status: passport.result.status,
  };
};
