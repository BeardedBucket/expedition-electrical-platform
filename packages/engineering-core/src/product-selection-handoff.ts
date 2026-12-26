import type { EngineeringEvaluationContext } from './evaluation-authority.js';
import { scopedFunctionalAuthorityStatus } from './functional-engineering-evaluation.js';
import type { ComponentLibraryRecord } from './component-library.js';
import {
  bindInstalledSourceDrafts,
  type InstalledSourceDraftScenario,
} from './installed-source-draft-bridge.js';
import { bindInstalledPv, type InstalledPvScenario } from './installed-pv-bridge.js';
import {
  bindInstalledOperating,
  type InstalledOperatingScenario,
} from './installed-operating-bridge.js';
import type {
  WholeSystemEvaluationInput,
  InstalledSystemRequirements,
} from './engineering-passport-contracts.js';
import type {
  ProductSelectionResult,
  StorageAssemblyIntent,
} from './product-selection-contracts.js';
import {
  selectorUsesPortRecommendations,
  selectorUsesSeriesVoltage,
  validateSelectionForHandoff,
} from './product-selection.js';
import { currentPortRecommendationInput } from './logical-port-recommendations.js';
import {
  pureSeriesPortVoltageBasis,
  usesPureSeriesPortVoltage,
} from './nominal-domain-semantics.js';
import { serializePassportValue } from './portable-json.js';
import { assertPassportSchema } from './passport-integrity.js';
import {
  attachFittedSelectionEvidence,
  type FittedSelectionEvidence,
} from './fitted-selection-evidence.js';
import type { ArchitectureDemandEndpoint } from './architecture-generation-contracts.js';
import type { FunctionalEngineeringContext } from './engineering-functions.js';
import type { InstalledPowerTopology } from './installed-power-topology.js';
import { realizeFittedRoutes, type FittedRouteRefinement } from './fitted-route-refinement.js';

/** Installation-owned evidence about the selected graph. An optional directed
 * refinement realizes an exact abstract wire, preserving route endpoints and
 * selected product witnesses. Fitted records use the usual evidence authority. */
export interface FittedWiringHandoff
  extends
    Pick<
      InstalledPowerTopology,
      | 'source_protection'
      | 'proposed_installation'
      | 'automatic_dc_faults'
      | 'fitted_conductors'
      | 'return_links'
      | 'installed_circuits'
      | 'storage_assembly'
      | 'pv_array'
      | 'pv_arrays'
      | 'directional_dc_conversion'
      | 'dc_dispatch'
      | 'shared_dc_cables'
      | 'ac_system'
    >,
    FittedSelectionEvidence {
  readonly route_refinement?: FittedRouteRefinement;
  readonly component_records?: readonly ComponentLibraryRecord[];
  readonly component_instances?: WholeSystemEvaluationInput['architecture']['installation']['component_instances'];
  readonly bindings?: InstalledPowerTopology['bindings'];
}

type ExactDemandSchedule = {
  readonly demand_id: string;
  readonly schedule: NonNullable<
    NonNullable<InstalledSystemRequirements['project_demands']>[number]['schedule']
  >;
};

/** Reference/ownership admission is reusable before option-space expansion, including
 * when no product choice can materialize. This does not evaluate schedule engineering.
 */
export const assertExactDemandSchedules = (
  demands: readonly ArchitectureDemandEndpoint[],
  schedules: readonly ExactDemandSchedule[],
): void => {
  if (new Set(schedules.map((s) => s.demand_id)).size !== schedules.length)
    throw new TypeError('Duplicate exact project demand schedule.');
  for (const schedule of schedules) {
    const demand = demands.find((d) => d.id === schedule.demand_id);
    if (!demand)
      throw new TypeError('Exact schedule references a missing requirement-owned demand.');
    if (
      demand.schedule !== undefined &&
      serializePassportValue(demand.schedule) !== serializePassportValue(schedule.schedule)
    )
      throw new TypeError('Exact timing cannot replace an upstream requirement-owned schedule.');
  }
};

export interface SelectedRoleBinding {
  readonly role_id: string;
  readonly component_id: string;
  readonly binding_id: string;
  readonly assembly?: StorageAssemblyIntent;
}

/** A direct Phase 5 storage selection represents one unit. Only the selector's
 * explicit assembly can represent additional units. This is proposed geometry,
 * never permission to interconnect batteries or evidence of a fitted bank. */
export function selectedBankCounts(assembly?: StorageAssemblyIntent) {
  return {
    series_count: assembly?.series_count ?? 1,
    parallel_count: assembly?.parallel_count ?? 1,
  };
}

/** Caller selects exact witnesses; this adapter neither ranks nor picks one implicitly.
 * One distinct instance per Phase 4 role prevents accidental physical reuse of a model.
 * Missing/null witnesses are rejected: an exact system cannot manufacture absent ports
 * or a missing owned product. Such selection artifacts remain portable for upstream work.
 */
export const bindProductSelection = (
  selection: ProductSelectionResult,
  choices: readonly SelectedRoleBinding[],
  options: {
    readonly evaluation_context?: EngineeringEvaluationContext;
    readonly functional_engineering?: FunctionalEngineeringContext;
    readonly installed_pv?: InstalledPvScenario;
    readonly installed_operating?: InstalledOperatingScenario;
    readonly installed_source_drafts?: InstalledSourceDraftScenario;
    readonly fitted_wiring?: FittedWiringHandoff;
    /** Solar source models are installation evidence, not new Phase 4 roles.
     * Each explicit module port is associated with an existing source endpoint;
     * no missing port, source capacity or manufacturer permission is inferred. */
    readonly pv_modules?: readonly {
      instance_id: string;
      record: ComponentLibraryRecord;
      port_id: string;
      source_endpoint_id: string;
    }[];
    readonly evaluation_hours?: number;
    readonly device_states?: InstalledSystemRequirements['load_states'];
    /** Later exact-evaluation timing for requirement-owned endpoints. Existing
     * Phase 4 schedules cannot be replaced; inherited conditions are never removed.
     * Timing does not assert shared capacity, dispatch or architecture feasibility.
     */
    readonly project_demand_schedules?: readonly ExactDemandSchedule[];
  } = {},
  currentMeasurementRatings = true,
): {
  input: WholeSystemEvaluationInput;
  catalog: readonly ComponentLibraryRecord[];
  selection_digest: string;
  pv_binding?: ReturnType<typeof bindInstalledPv>;
  operating_binding?: ReturnType<typeof bindInstalledOperating>;
  source_draft_binding?: ReturnType<typeof bindInstalledSourceDrafts>;
} => {
  const result = validateSelectionForHandoff(selection, options.evaluation_context);
  const candidate = result.input.generation.candidates.find(
    (c) => c.id === result.input.candidate_id,
  )!;
  if (
    choices.length !== result.roles.length ||
    new Set(choices.map((c) => c.role_id)).size !== choices.length
  )
    throw new TypeError('Exact handoff requires one explicit binding for every mandatory role.');
  const selected = result.roles.map((role) => {
    const choice = choices.find((c) => c.role_id === role.role.id);
    if (!choice) throw new TypeError('Missing mandatory role choice.');
    const product = role.candidates.find(
      (c) =>
        c.component_id === choice.component_id &&
        serializePassportValue(c.assembly ?? null) ===
          serializePassportValue(choice.assembly ?? null) &&
        c.bindings.some((b) => b.id === choice.binding_id),
    );
    const binding = product?.bindings.find((b) => b.id === choice.binding_id);
    if (
      !product ||
      !binding ||
      Object.values(binding.witness.interfaces).some((p) => p === null) ||
      Object.values(binding.witness.paths).some((p) => p === null)
    )
      throw new TypeError(
        'Selected exact witness is missing, unresolved in identity, or outside retained fixed intent.',
      );
    return { role, product, binding };
  });
  const mandatoryConditions: NonNullable<
    InstalledSystemRequirements['mandatory_conditions']
  >[number][] = selected
    .filter((s) => {
      if (s.binding.status === 'ELIGIBLE') return false;
      const assembly = options.fitted_wiring?.storage_assembly;
      const exact =
        assembly &&
        candidate.topology.bindings.find(
          (binding) =>
            binding.id === assembly.bank_binding_id && binding.role_id === s.role.role.id,
        );
      // Phase 5 deliberately withholds member-dependent permission. Its only
      // deferred gates may transfer to the mandatory, exact installed layout
      // evaluation. Missing fixtures, other unknowns and all NOs remain.
      const deferred =
        s.binding.status === 'UNRESOLVED' &&
        exact &&
        s.product.assembly &&
        !s.binding.functional_diagnostic &&
        !s.role.upstream_unresolved.length &&
        s.binding.gates.every((gate) => gate.truth === 'YES') &&
        s.binding.assembly_gates.some((gate) => gate.truth === 'UNKNOWN') &&
        s.binding.assembly_gates.every(
          (gate) =>
            gate.truth === 'YES' ||
            (gate.truth === 'UNKNOWN' && gate.reason === 'assembly_permission_unknown'),
        );
      return !deferred;
    })
    .map((s) => ({
      id: s.role.role.id,
      subject_id: s.binding.id,
      artifact_digest: result.result_digest,
      status: s.binding.status === 'BLOCKED' ? 'blocked' : 'unresolved',
      // Model diagnostics include alternative witnesses; only this witness and
      // its required upstream capacity dependencies describe the installation.
      reason_codes: [
        ...new Set([
          ...s.binding.gates.filter((g) => g.truth !== 'YES').map((g) => g.reason),
          ...s.binding.assembly_gates.filter((g) => g.truth !== 'YES').map((g) => g.reason),
          ...(s.binding.functional_diagnostic &&
          scopedFunctionalAuthorityStatus(
            s.binding.functional_diagnostic,
            options.evaluation_context,
          ) === 'BLOCKED'
            ? ['functional_diagnostic_blocked']
            : []),
          ...(s.role.upstream_unresolved.length ? ['upstream_requirement_unresolved'] : []),
        ]),
      ].sort(),
    }));
  if (candidate.structural_evaluation.status !== 'structurally_viable')
    mandatoryConditions.push({
      id: 'architecture',
      subject_id: candidate.id,
      artifact_digest: candidate.candidate_digest,
      status: candidate.structural_evaluation.status,
      reason_codes: [
        ...candidate.structural_evaluation.unresolved_decision_ids,
        ...candidate.structural_evaluation.blocked_decision_ids,
      ],
    });
  const acFeeder = result.input.generation.input.requirements.ac_feeder;
  const installedAc = options.fitted_wiring?.ac_system;
  if (acFeeder && !installedAc)
    mandatoryConditions.push({
      id: 'ac-installation',
      subject_id: candidate.id,
      artifact_digest: candidate.candidate_digest,
      status: 'unresolved',
      reason_codes: ['exact_installed_ac_system_required'],
    });
  if (
    installedAc &&
    (!acFeeder ||
      (acFeeder.version === 'broader-ac-feeder.v4'
        ? installedAc.version === 'installed-ac-system.v9'
          ? 'installed-ac-system.v9'
          : 'installed-ac-system.v8'
        : acFeeder.version === 'broader-ac-feeder.v3'
          ? installedAc.version === 'installed-ac-system.v9' ||
            installedAc.version === 'installed-ac-system.v8'
            ? installedAc.version
            : installedAc.version === 'installed-ac-system.v7'
              ? 'installed-ac-system.v7'
              : 'installed-ac-system.v6'
          : acFeeder.version === 'broader-ac-feeder.v2'
            ? 'installed-ac-system.v5'
            : acFeeder.version === 'broader-ac-feeder.v1'
              ? 'installed-ac-system.v4'
              : acFeeder.version === 'single-phase-ac-feeder.v3'
                ? 'installed-ac-system.v3'
                : acFeeder.version === 'single-phase-ac-feeder.v2'
                  ? 'installed-ac-system.v2'
                  : 'installed-ac-system.v1') !== installedAc.version ||
      ((acFeeder.version === 'broader-ac-feeder.v1' ||
        acFeeder.version === 'broader-ac-feeder.v2' ||
        acFeeder.version === 'broader-ac-feeder.v3' ||
        acFeeder.version === 'broader-ac-feeder.v4') &&
        acFeeder.mode !==
          (installedAc.requirements.split_phase
            ? 'split_phase'
            : installedAc.requirements.power_assist
              ? 'power_assist'
              : 'single_phase')) ||
      (acFeeder.version === 'broader-ac-feeder.v4') !==
        Boolean(installedAc.requirements.coordinated_inverters) ||
      serializePassportValue(acFeeder.conversion ?? null) !==
        serializePassportValue(installedAc.requirements.conversion ?? null) ||
      acFeeder.arrangement !== installedAc.arrangement ||
      acFeeder.voltage_v !== installedAc.requirements.voltage_v ||
      acFeeder.frequency_hz !== installedAc.requirements.frequency_hz)
  )
    throw new TypeError('The installed AC system must match its exact selected architecture.');
  const assumptions = [...result.input.generation.input.assumptions];
  const schedules = options.project_demand_schedules ?? [];
  assertExactDemandSchedules(candidate.demand_endpoints, schedules);
  const projectDemands = candidate.demand_endpoints.map((demand) => {
    const schedule = demand.schedule ?? schedules.find((s) => s.demand_id === demand.id)?.schedule;
    const pointer = demand.provenance.find((p) => p.kind === 'requirement');
    if (!pointer || pointer.kind !== 'requirement')
      throw new TypeError('Demand lacks exact requirement provenance.');
    return {
      id: demand.id,
      domain_id: demand.domain_id,
      provenance: {
        requirement_id: demand.source_requirement_id,
        pointer: pointer.pointer,
      },
      ...(demand.required_power_w === undefined
        ? {}
        : { required_power_w: demand.required_power_w }),
      ...(schedule === undefined
        ? {}
        : {
            schedule,
            // Upstream ownership wins even when late input repeats identical
            // timing. Otherwise the exact-evaluation declaration is its origin,
            // with no claim that the original requirement asserted this value.
            schedule_provenance:
              demand.schedule === undefined
                ? { origin: 'evaluation_input' as const }
                : {
                    origin: 'requirement' as const,
                    requirement_id: demand.source_requirement_id,
                    pointer: `${pointer.pointer}/schedule`,
                  },
          }),
    };
  });
  const byRole = new Map(selected.map((s) => [s.role.role.id, s]));
  let input: WholeSystemEvaluationInput = {
    ...(options.evaluation_context
      ? { evaluation_provenance: options.evaluation_context.provenance }
      : {}),
    assumptions,
    architecture: {
      installation: {
        schema_version: '1.0.0',
        id: 'phase5.bound-system',
        name: 'Explicit product role bindings',
        status: 'selected',
        component_instances: selected.map((s) => ({
          id: s.role.role.id,
          component_id: s.product.component_id,
          status: 'selected',
        })),
      },
      power_topology: {
        domains: candidate.topology.domains,
        bindings: candidate.topology.bindings.map((b) => ({
          id: b.id,
          instance_id: b.role_id,
          port_id: byRole.get(b.role_id)!.binding.witness.interfaces[b.interface_id]!,
          domain_id: b.domain_id,
        })),
        edges: candidate.topology.edges.map((e) =>
          e.kind === 'wire'
            ? e
            : {
                id: e.id,
                kind: 'power_path' as const,
                from: e.from,
                to: e.to,
                instance_id: e.role_id,
                power_path_id: byRole.get(e.role_id)!.binding.witness.paths[e.path_id]!,
              },
        ),
      },
    },
    requirements: {
      ...(result.input.generation.input.requirements.project_default_policy
        ? {
            project_default_policy:
              result.input.generation.input.requirements.project_default_policy,
          }
        : {}),
      ...(result.input.generation.input.requirements.standards_plan
        ? { standards_plan: result.input.generation.input.requirements.standards_plan }
        : {}),
      ...(result.input.generation.input.requirements.operational_plan
        ? { operational_plan: result.input.generation.input.requirements.operational_plan }
        : {}),
      ...(result.input.generation.input.requirements.operating_point
        ? {
            operating_point: {
              ...result.input.generation.input.requirements.operating_point,
              coincident_load_ids: candidate.demand_endpoints.map((d) => d.id),
            },
          }
        : {}),
      id: result.input.generation.input.requirements.id,
      house_domain_id: 'house',
      ...(options.evaluation_hours === undefined
        ? {}
        : { evaluation_hours: options.evaluation_hours }),
      project_demands: projectDemands,
      mandatory_conditions: mandatoryConditions,
      supplies: candidate.topology.routes.map((route) => {
        const endpoint = candidate.demand_endpoints.find((d) => d.id === route.to);
        // A charging output is an explicit point dispatch, not a downstream load
        // endpoint. Retain it through handoff so bus balance cannot silently omit
        // generation. Historical scheduled handoffs keep their original shape.
        const charging = result.input.generation.input.requirements.operating_point
          ? result.input.generation.input.requirements.charging_sources.find(
              (s) => route.id === `charge.${s.id}` && s.purpose !== 'supply_only',
            )
          : undefined;
        const ac = result.input.generation.input.requirements.ac_feeder;
        const coupling =
          route.id === 'ac.coupling.inversion'
            ? (ac?.coordinated_input_w?.[0] ?? ac?.inverter_input_w)
            : route.id === 'ac.coupling.inversion.secondary'
              ? ac?.coordinated_input_w?.[1]
              : route.id === 'ac.coupling.charge'
                ? ac?.charger_output_w
                : undefined;
        const power = endpoint?.required_power_w ?? charging?.required_output_power_w ?? coupling;
        return {
          id: route.id,
          from: route.from,
          to: route.to,
          edge_ids: route.edge_ids,
          ...(power === undefined ? {} : { required_power_w: power }),
          ...(endpoint?.requires_isolation === undefined
            ? {}
            : { requires_isolation: endpoint.requires_isolation }),
        };
      }),
      load_states: options.device_states ?? [],
      battery_banks: selected
        .filter((s) => s.role.role.function === 'storage')
        .map((s) => {
          const energy = s.role.role.constraints.find(
            (c) => c.kind === 'minimum_nominal_storage_energy',
          );
          return {
            id: s.role.role.id,
            instance_id: s.role.role.id,
            domain_id: candidate.topology.bindings.find((b) => b.role_id === s.role.role.id)!
              .domain_id,
            ...selectedBankCounts(s.product.assembly),
            ...(selectorUsesSeriesVoltage(result.selector_revision) &&
            (s.product.assembly?.series_count ?? 1) > 1 &&
            result.input.corpus.some(
              (record) => record.id === s.product.component_id && usesPureSeriesPortVoltage(record),
            )
              ? { port_voltage_basis: pureSeriesPortVoltageBasis }
              : {}),
            ...(energy?.kind === 'minimum_nominal_storage_energy'
              ? { required_nominal_energy_wh: energy.energy_wh }
              : {}),
          };
        }),
    },
  };
  // Fresh ownership prevents edits to handoff schedules or bindings from mutating
  // the portable selection artifact. Canonical records stay real, exact snapshots.
  const catalog = [...result.input.corpus];
  if (selectorUsesPortRecommendations(result.selector_revision))
    input = currentPortRecommendationInput(input, catalog);
  if (options.pv_modules?.length) {
    const modules = options.pv_modules;
    // A submitted string can own module *membership* before anyone knows the
    // physical tracker layout. Accept only the very selection inventory and
    // context just evaluated. It supplies neither fitted wires nor a circuit.
    const planned = result.input.functional_engineering;
    const logical =
      !options.installed_pv &&
      planned &&
      options.functional_engineering &&
      planned.context.version === 'functional-engineering.v2' &&
      serializePassportValue(planned.context) ===
        serializePassportValue(options.functional_engineering)
        ? planned.context.arrays?.flatMap((array) =>
            array.strings.flatMap((string) =>
              string.module_instance_ids.map((instance_id) => ({
                instance_id,
                string,
                use: planned.context.uses.find((u) => u.id === array.controller_use_id),
              })),
            ),
          )
        : undefined;
    if (!options.installed_pv && !logical?.length)
      throw new Error('PV module materialization requires an explicit PV scenario');
    if (
      logical &&
      (logical.length !== modules.length || logical.some((m) => m.string.tracker_id !== null))
    )
      throw Error(
        'Expected the exact proposed string inventory without a fitted tracker assignment',
      );
    if (
      options.installed_pv &&
      !['installed-pv-scenario.v2', 'installed-pv-scenario.v3'].includes(
        options.installed_pv.version,
      )
    )
      throw new Error('Unsupported physical PV inventory version');
    const inventory = options.installed_pv
      ? Object.values(options.installed_pv.module_instances).flatMap((v) => v ?? [])
      : modules;
    if (new Set(inventory.map((m) => m.instance_id)).size !== inventory.length)
      throw new Error('Duplicate physical PV module ownership');
    if (
      modules.some(
        (m) => !inventory.some((p) => p.instance_id === m.instance_id && p.port_id === m.port_id),
      )
    )
      throw new Error('Unrelated PV module or mismatched physical port inventory');
    if (
      new Set(modules.map((m) => m.instance_id)).size !== modules.length ||
      modules.some((m) =>
        input.architecture.installation.component_instances?.some((i) => i.id === m.instance_id),
      )
    )
      throw new Error('Duplicate PV module instance');
    const pvBindings = modules.map((m) => {
      const endpoint = candidate.topology.domains.find((e) => e.id === m.source_endpoint_id);
      if (
        !endpoint ||
        endpoint.kind !== 'pv_dc' ||
        !result.input.generation.input.requirements.charging_sources.some(
          (s) => s.kind === 'solar' && `domain.source.${s.id}` === endpoint.id,
        )
      )
        throw new Error('PV module must bind an existing solar source endpoint');
      if (logical) {
        const member = logical.filter((i) => i.instance_id === m.instance_id);
        const item = member[0];
        if (
          member.length !== 1 ||
          !item?.use ||
          !planned?.instances.some(
            (i) => i.id === m.instance_id && i.component_id === m.record.id,
          ) ||
          !catalog.some((c) => c.id === m.record.id) ||
          !m.record.engineering_profile?.functional_model?.functions.some(
            (f) =>
              f.kind === 'pv_source' &&
              f.interfaces.some((i) => i.port_id === m.port_id && i.role === 'output'),
          ) ||
          !input.architecture.power_topology.bindings.some(
            (b) =>
              b.instance_id === item.use!.instance_id &&
              b.port_id === item.string.terminal_id &&
              b.domain_id === endpoint.id,
          )
        )
          throw Error('Unrelated proposed PV member, source endpoint or controller input');
      }
      if (options.installed_pv?.version === 'installed-pv-scenario.v3') {
        const scenario = options.installed_pv;
        const string = scenario.pv.strings.find((s) =>
          scenario.module_instances[s.id]?.some((member) => member.instance_id === m.instance_id),
        );
        if (
          !string ||
          !input.architecture.power_topology.bindings.some(
            (binding) =>
              binding.instance_id === scenario.controller_instance_id &&
              binding.port_id === string.terminal_id &&
              binding.domain_id === endpoint.id,
          )
        )
          throw new TypeError('PV member must bind the exact selected controller terminal domain.');
      }
      const ports = m.record.ports?.filter((p) => p.id === m.port_id) ?? [];
      const port = ports[0];
      if (ports.length !== 1 || !port || port.domain !== 'dc' || port.direction !== 'output')
        throw new Error('Exact declared DC output port required for PV source');
      const existing = catalog.find((r) => r.id === m.record.id);
      if (existing && serializePassportValue(existing) !== serializePassportValue(m.record))
        throw new Error('Conflicting PV record snapshots');
      if (!existing) catalog.push(m.record);
      return {
        id: `pv-module.${m.instance_id}`,
        ...(logical || options.installed_pv?.version === 'installed-pv-scenario.v3'
          ? { binding_scope: 'pv_series_member' as const }
          : {}),
        instance_id: m.instance_id,
        port_id: m.port_id,
        domain_id: endpoint.id,
      };
    });
    input = {
      ...input,
      architecture: {
        ...input.architecture,
        installation: {
          ...input.architecture.installation,
          component_instances: [
            ...(input.architecture.installation.component_instances ?? []),
            ...modules.map((m) => ({
              id: m.instance_id,
              component_id: m.record.id,
              status: 'selected' as const,
            })),
          ],
        },
        power_topology: {
          ...input.architecture.power_topology,
          bindings: [...input.architecture.power_topology.bindings, ...pvBindings],
          // A source-domain association does not prove a wire. In particular,
          // wiring every series piece directly to the endpoint would fabricate
          // parallel connectivity. Keep the inherited graph; circuit proof is
          // explicitly unresolved in the PV bridge until a consumer models it.
          edges: input.architecture.power_topology.edges,
        },
      },
    };
  }
  if (options.functional_engineering)
    input = {
      ...input,
      requirements: {
        ...input.requirements,
        functional_engineering: options.functional_engineering,
      },
    };
  if (options.fitted_wiring) {
    const {
      component_records,
      component_instances,
      bindings,
      source_protection,
      proposed_installation,
      automatic_dc_faults,
      fitted_conductors,
      return_links,
      installed_circuits,
      storage_assembly,
      pv_array,
      pv_arrays,
      directional_dc_conversion,
      dc_dispatch,
      ac_system,
      shared_dc_cables,
      route_refinement,
    } = options.fitted_wiring;
    for (const record of component_records ?? []) {
      if (!component_instances?.some((instance) => instance.component_id === record.id))
        throw new TypeError('Fitted wiring record requires an exact added instance.');
      const existing = catalog.find((entry) => entry.id === record.id);
      if (existing && serializePassportValue(existing) !== serializePassportValue(record))
        throw new TypeError('Fitted wiring cannot replace an exact catalog record.');
      if (!existing) catalog.push(record);
    }
    const { installation, power_topology: topology } = input.architecture;
    input = {
      ...input,
      architecture: {
        installation: {
          ...installation,
          component_instances: [
            ...(installation.component_instances ?? []),
            ...(component_instances ?? []),
          ],
        },
        power_topology: {
          ...topology,
          bindings: [...topology.bindings, ...(bindings ?? [])],
          ...(source_protection === undefined ? {} : { source_protection }),
          ...(proposed_installation === undefined ? {} : { proposed_installation }),
          ...(automatic_dc_faults === undefined ? {} : { automatic_dc_faults }),
          ...(fitted_conductors === undefined ? {} : { fitted_conductors }),
          ...(return_links === undefined ? {} : { return_links }),
          ...(installed_circuits === undefined ? {} : { installed_circuits }),
          ...(storage_assembly === undefined ? {} : { storage_assembly }),
          ...(pv_array === undefined ? {} : { pv_array }),
          ...(pv_arrays === undefined ? {} : { pv_arrays }),
          ...(directional_dc_conversion === undefined ? {} : { directional_dc_conversion }),
          ...(dc_dispatch === undefined ? {} : { dc_dispatch }),
          ...(ac_system === undefined ? {} : { ac_system }),
          ...(shared_dc_cables === undefined ? {} : { shared_dc_cables }),
        },
      },
    };
    const exactEvidence =
      options.fitted_wiring.connection_requirement_basis !== undefined ||
      options.fitted_wiring.connection_requirements !== undefined ||
      options.fitted_wiring.connection_verifications !== undefined ||
      options.fitted_wiring.pv_voltage_bases !== undefined ||
      options.fitted_wiring.battery_bases !== undefined;
    if (exactEvidence) input = attachFittedSelectionEvidence(input, catalog, options.fitted_wiring);
    if (route_refinement !== undefined) {
      input = realizeFittedRoutes(
        input,
        catalog,
        route_refinement,
        { selection_digest: result.result_digest, candidate_id: candidate.id },
        new Set(component_instances?.map((instance) => instance.id)),
        new Set(bindings?.map((binding) => binding.id)),
      );
    }
    // Validate the portable graph at this Node handoff. The pure topology
    // helpers are also consumed by browser-safe circuit sizing.
    if (
      exactEvidence ||
      route_refinement !== undefined ||
      storage_assembly !== undefined ||
      pv_array !== undefined ||
      pv_arrays !== undefined ||
      directional_dc_conversion !== undefined ||
      dc_dispatch !== undefined ||
      ac_system !== undefined ||
      shared_dc_cables !== undefined
    )
      assertPassportSchema(input, 'input');
  }
  const pvBinding = options.installed_pv
    ? bindInstalledPv(input, catalog, options.installed_pv, options.evaluation_context)
    : undefined;
  // Preserve every earlier architecture/selection/PV hold before applying the
  // exact operating requirement gate. This adds no ports, wiring or chosen roles.
  const operatingBinding = options.installed_operating
    ? bindInstalledOperating(
        pvBinding?.bound_input ?? input,
        catalog,
        options.installed_operating,
        currentMeasurementRatings,
      )
    : undefined;
  const sourceDraftBinding = options.installed_source_drafts
    ? bindInstalledSourceDrafts(
        operatingBinding?.input ?? pvBinding?.bound_input ?? input,
        catalog,
        options.installed_source_drafts,
      )
    : undefined;
  return JSON.parse(
    serializePassportValue({
      input:
        sourceDraftBinding?.input ?? operatingBinding?.input ?? pvBinding?.bound_input ?? input,
      catalog,
      ...(pvBinding ? { pv_binding: pvBinding } : {}),
      ...(operatingBinding ? { operating_binding: operatingBinding } : {}),
      ...(sourceDraftBinding ? { source_draft_binding: sourceDraftBinding } : {}),
      selection_digest: result.result_digest,
    }),
  ) as {
    input: WholeSystemEvaluationInput;
    catalog: readonly ComponentLibraryRecord[];
    selection_digest: string;
    pv_binding?: ReturnType<typeof bindInstalledPv>;
    operating_binding?: ReturnType<typeof bindInstalledOperating>;
    source_draft_binding?: ReturnType<typeof bindInstalledSourceDrafts>;
  };
};
