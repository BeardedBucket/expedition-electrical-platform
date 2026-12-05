import {
  architectureGenerationPolicy,
  generateArchitectures,
  type ArchitectureCandidate,
  type ArchitectureGenerationResult,
} from './architecture-generation.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import { conversionPowerToCurrent } from './calculations.js';
import { evaluateChargingBus } from './charging-control.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { DcDesignInput, DcDemandCase } from './dc-system-design-contracts.js';
import { fitDcDesign } from './dc-system-design-fitting.js';
import { searchDcDesign, type ChooseDesignOption } from './dc-system-design-search.js';
import type { FunctionalEngineeringContext } from './engineering-functions.js';
import { simulateEnergyTrajectory, type OperationalSlice } from './operational-plan.js';
import { passportDigest, serializePassportValue } from './portable-json.js';
import {
  bindProductSelection,
  evaluateProductSelection,
  type ProductSelectionResult,
  type SelectedRoleBinding,
} from './product-selection.js';
import { evaluateRecommendation } from './recommendation.js';
import { assertRecommendationSchema } from './recommendation-validation.js';

export type * from './dc-system-design-contracts.js';

type Case = DcDesignInput['operating_cases'][number];
type FixedRoles = NonNullable<Parameters<typeof evaluateProductSelection>[0]['fixed_existing']>;
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const dc = (nominal_voltage_v: number) => ({ kind: 'dc' as const, nominal_voltage_v });
const nonnegative = (n: number) => Number.isFinite(n) && n >= 0;
const positive = (n: number) => nonnegative(n) && n > 0;

function unique(ids: readonly string[]) {
  return (
    ids.every((id) => typeof id === 'string' && id.trim().length > 0) &&
    new Set(ids).size === ids.length
  );
}

function validate(input: DcDesignInput) {
  const basis = input.installation;
  // Operational replay embeds one exact selection and proof per case. These
  // conservative work bounds cap that portable expansion independently of
  // Phase 4's architecture search and Phase 6's per-recommendation budget.
  if (
    input.schema_version !== 'dc-system-design.v1' ||
    !unique([input.id, input.source.id]) ||
    !input.house_voltages_v.length ||
    input.house_voltages_v.length > 8 ||
    new Set(input.house_voltages_v).size !== input.house_voltages_v.length ||
    !input.house_voltages_v.every(positive) ||
    !input.loads.length ||
    input.loads.length > 24 ||
    !input.operating_cases.length ||
    input.operating_cases.length > 24 ||
    input.catalog.length > 128 ||
    !input.cables.length ||
    input.cables.length > 12 ||
    !unique(input.loads.map((row) => row.id)) ||
    !unique(input.operating_cases.map((row) => row.id)) ||
    !unique(input.catalog.map((row) => row.id)) ||
    !unique(input.assumptions.map((row) => row.id)) ||
    !unique(input.cables.map((row) => row.id)) ||
    !input.assumptions.some((a) => a.id === basis.assumption_id && a.origin === 'project') ||
    ![
      basis.feeder_length_m,
      basis.converter_lead_length_m,
      basis.source_lead_length_m,
      basis.maximum_drop_v,
      basis.source_to_protector_length_m,
      input.source.voltage_v,
      input.source.maximum_current_a,
      input.storage.minimum_nominal_energy_wh,
    ].every(positive) ||
    !Number.isFinite(basis.ambient_c) ||
    (basis.fault && basis.fault.prospective_a.min > basis.fault.prospective_a.max) ||
    (basis.overload && basis.overload.current_a.min > basis.overload.current_a.max) ||
    ![input.storage.initial_soc, input.storage.minimum_soc].every(
      (n) => nonnegative(n) && n <= 1,
    ) ||
    input.storage.minimum_soc > input.storage.initial_soc ||
    input.storage.maximum_soc < input.storage.initial_soc ||
    input.storage.maximum_soc <= input.storage.minimum_soc ||
    ![
      input.storage.usable_fraction,
      input.storage.charge_efficiency,
      input.storage.discharge_efficiency,
    ].every((n) => positive(n) && n <= 1) ||
    input.loads.some(
      (row) => ![row.voltage_v, row.running_power_w, row.branch_length_m].every(positive),
    ) ||
    input.operating_cases.some(
      (row) =>
        !positive(row.hours) ||
        !nonnegative(row.source_available_w) ||
        !nonnegative(row.requested_charge_a) ||
        !unique(row.active_load_ids) ||
        row.active_load_ids.some((id) => !input.loads.some((load) => load.id === id)),
    ) ||
    input.loads.some(
      (row) => !input.operating_cases.some((point) => point.active_load_ids.includes(row.id)),
    ) ||
    !unique(input.fixed_equipment.map((row) => JSON.stringify([row.role, row.load_id ?? null]))) ||
    input.fixed_equipment.some((row) =>
      row.role === 'conversion'
        ? !input.loads.some((l) => l.id === row.load_id)
        : row.load_id !== undefined,
    ) ||
    (input.charging_control &&
      !input.assumptions.some(
        (a) => a.id === input.charging_control?.assumption_id && a.origin === 'project',
      ))
  )
    throw new TypeError('Invalid or out-of-bounds DC system design requirements.');
}

function generate(
  input: DcDesignInput,
  volts: number,
  point: Case,
  outputW: number,
): ArchitectureGenerationResult {
  return generateArchitectures(
    {
      schema_version: '2.0.0',
      assumptions: input.assumptions,
      requirements: {
        id: input.id,
        fixed_house_voltage_v: volts,
        central_dc_feeder: { version: 'central-dc-feeder.v1' },
        loads: input.loads.map((load) => ({
          id: load.id,
          domain: dc(load.voltage_v),
          required_power_w: point.active_load_ids.includes(load.id) ? load.running_power_w : 0,
          ...(load.requires_isolation === undefined
            ? {}
            : { requires_isolation: load.requires_isolation }),
        })),
        storage: {
          required: true,
          minimum_nominal_energy_wh: input.storage.minimum_nominal_energy_wh,
        },
        charging_sources: [
          {
            id: input.source.id,
            kind: 'vehicle',
            domain: dc(input.source.voltage_v),
            required_output_power_w: outputW,
          },
        ],
        operating_point: {
          version: 'engineering-operating-point.v1',
          // Zero-watt routes preserve topology for inactive loads and have no
          // demand. Phase 4 and 5 still see the full physical inventory.
          coincident_load_ids: input.loads.map((l) => l.id),
          external_supplies: [
            {
              domain_id: 'domain.source.' + input.source.id,
              voltage_v: input.source.voltage_v,
              current_limit_a: input.source.maximum_current_a,
              power_limit_w: Math.min(
                point.source_available_w,
                input.source.maximum_current_a * input.source.voltage_v,
              ),
              assumption_id: input.installation.assumption_id,
            },
          ],
        },
      },
    },
    {
      ...architectureGenerationPolicy,
      candidate_house_voltages_v: [...input.house_voltages_v].sort((a, b) => a - b),
    },
  );
}

function fixedRoles(
  input: DcDesignInput,
  candidate: ArchitectureCandidate,
): FixedRoles | undefined {
  const fixed = input.fixed_equipment.map((row) => {
    const role =
      row.role === 'storage'
        ? 'storage'
        : row.role === 'charging'
          ? 'charging.' + input.source.id
          : candidate.required_roles.find(
              (r) =>
                r.function === 'dc_conversion' &&
                r.output_capacity.some((c) =>
                  c.demand_endpoint_ids.includes('demand.' + row.load_id),
                ),
            )?.id;
    return role && candidate.required_roles.some((r) => r.id === role)
      ? { role_id: role, component_id: row.component_id }
      : undefined;
  });
  if (fixed.some((row) => row === undefined)) return;
  const owned = new Map<string, FixedRoles[number]>();
  for (const row of fixed) {
    if (!row) continue;
    if (owned.has(row.role_id) && owned.get(row.role_id)!.component_id !== row.component_id) return;
    owned.set(row.role_id, row);
  }
  return [...owned.values()];
}

function select(input: DcDesignInput, generation: ArchitectureGenerationResult, fixed: FixedRoles) {
  const candidate = generation.candidates[0]!;
  return evaluateProductSelection({
    schema_version: '1.0.0',
    generation,
    candidate_id: candidate.id,
    corpus: input.catalog,
    fixed_existing: fixed,
    assemblies: [],
  });
}

function exactChoices(
  selection: ProductSelectionResult,
  peers: readonly ProductSelectionResult[] = [],
  preferred?: { selection: ProductSelectionResult; choices: readonly SelectedRoleBinding[] },
  choose?: ChooseDesignOption,
) {
  const choices: SelectedRoleBinding[] = [];
  for (const { role, candidates } of selection.roles) {
    const prior = preferred?.choices.find((row) => row.role_id === role.id);
    const priorWitness = preferred?.selection.roles
      .find((r) => r.role.id === role.id)
      ?.candidates.find((r) => r.component_id === prior?.component_id)
      ?.bindings.find((b) => b.id === prior?.binding_id)?.witness;
    const physical = (witness: NonNullable<typeof priorWitness>) =>
      serializePassportValue([witness.interfaces, witness.paths]);
    const exact = candidates.flatMap((item) =>
      item.component_id && (!prior || item.component_id === prior.component_id)
        ? item.bindings
            .filter(
              (b) =>
                Object.values(b.witness.interfaces).every(Boolean) &&
                Object.values(b.witness.paths).every(Boolean) &&
                (!priorWitness || physical(b.witness) === physical(priorWitness)),
            )
            .map((binding) => ({ item, binding }))
        : [],
    );
    const rank = { ELIGIBLE: 0, UNRESOLVED: 1, BLOCKED: 2 };
    const worst = ({ item, binding }: (typeof exact)[number]) =>
      Math.max(
        rank[binding.status],
        ...peers.map((p) => {
          const candidate = p.roles
            .find((r) => r.role.id === role.id)
            ?.candidates.find((r) => r.component_id === item.component_id)
            ?.bindings.find((b) => physical(b.witness) === physical(binding.witness));
          return candidate ? rank[candidate.status] : rank.BLOCKED;
        }),
      );
    exact.sort(
      (a, b) =>
        worst(a) - worst(b) ||
        order(a.item.component_id!, b.item.component_id!) ||
        order(a.binding.id, b.binding.id),
    );
    // Retain unresolved options as potential fits. A known mandatory role
    // failure cannot be repaired by a later wire or breaker choice.
    const plausible = exact.filter((option) => worst(option) !== rank.BLOCKED);
    const selected = choose
      ? choose('role:' + role.id, plausible.length ? plausible : exact.slice(0, 1), (option) =>
          JSON.stringify([option.item.component_id, option.binding.id]),
        )
      : exact[0];
    if (!selected?.item.component_id) return;
    choices.push({
      role_id: role.id,
      component_id: selected.item.component_id,
      binding_id: selected.binding.id,
      ...(selected.item.assembly ? { assembly: selected.item.assembly } : {}),
    });
  }
  return choices;
}

function missingExactStatus(selection: ProductSelectionResult) {
  return selection.roles.some(
    ({ candidates }) =>
      candidates.length > 0 &&
      candidates.every(
        (candidate) =>
          candidate.bindings.length > 0 &&
          candidate.bindings.every((binding) => binding.status === 'BLOCKED'),
      ),
  )
    ? ('blocked' as const)
    : ('unresolved' as const);
}

function record(input: DcDesignInput, choices: readonly SelectedRoleBinding[], role: string) {
  return input.catalog.find(
    (r) => r.id === choices.find((row) => row.role_id === role)?.component_id,
  );
}

function efficiency(record: ComponentLibraryRecord | undefined) {
  return record &&
    hasCurrentCanonicalVerification(record) &&
    record.power_paths?.length === 1 &&
    typeof record.efficiency_fraction === 'number' &&
    positive(record.efficiency_fraction) &&
    record.efficiency_fraction <= 1
    ? record.efficiency_fraction
    : undefined;
}

function loadBusPower(
  input: DcDesignInput,
  selection: ProductSelectionResult,
  choices: readonly SelectedRoleBinding[],
  point: Case,
) {
  const topology = selection.input.generation.candidates[0]!.topology;
  let total = 0;
  for (const load of input.loads) {
    if (!point.active_load_ids.includes(load.id)) continue;
    const route = topology.routes.find((r) => r.to === 'demand.' + load.id)!;
    let watts = load.running_power_w;
    for (const edgeId of [...route.edge_ids].reverse()) {
      const edge = topology.edges.find((row) => row.id === edgeId)!;
      if (edge.kind !== 'required_power_path') continue;
      const eff = efficiency(record(input, choices, edge.role_id));
      if (eff === undefined) return;
      const upstream = topology.bindings.find((binding) => binding.id === edge.from);
      const voltageV = topology.domains.find(
        (domain) => domain.id === upstream?.domain_id,
      )?.nominal_voltage_v;
      if (voltageV === undefined) return;
      const calculation = conversionPowerToCurrent({ powerW: watts, voltageV, efficiency: eff });
      if (!calculation.ok) return;
      watts = calculation.value.inputPowerW;
    }
    total += watts;
  }
  return total;
}

function evaluateVoltage(input: DcDesignInput, volts: number) {
  const seed = input.operating_cases[0]!;
  const start = generate(input, volts, seed, 0);
  const candidate = start.candidates[0];
  if (!candidate)
    return {
      house_voltage_v: volts,
      status: 'unresolved' as const,
      issue: 'No architecture candidate.',
    };
  const fixed = fixedRoles(input, candidate);
  if (!fixed)
    return {
      house_voltage_v: volts,
      status: 'blocked' as const,
      issue: 'Fixed equipment does not bind a physical role in this architecture.',
    };
  const seedSelection = select(input, start, fixed);
  const otherCases = input.operating_cases
    .slice(1)
    .map((point) =>
      select(
        input,
        generate(
          input,
          volts,
          point,
          point.source_available_w > 0 ? point.requested_charge_a * volts : 0,
        ),
        fixed,
      ),
    );
  // Eight exact attempts bound default replay work. Callers can select up to
  // sixteen, independently of the number of retained operating cases.
  return searchDcDesign(input.max_design_attempts ?? 8, (choose) =>
    evaluateCombination(input, volts, fixed, seedSelection, otherCases, choose),
  );
}

function evaluateCombination(
  input: DcDesignInput,
  volts: number,
  fixed: FixedRoles,
  seedSelection: ProductSelectionResult,
  otherCases: readonly ProductSelectionResult[],
  choose: ChooseDesignOption,
) {
  const choices = exactChoices(seedSelection, otherCases, undefined, choose);
  if (!choices)
    return {
      house_voltage_v: volts,
      status: missingExactStatus(seedSelection),
      issue: 'No exact product interfaces and paths for all mandatory roles.',
      selection: seedSelection,
    };
  const bank = record(input, choices, 'storage');
  const charger = record(input, choices, 'charging.' + input.source.id);
  const chargerEfficiency = efficiency(charger);
  if (!bank || chargerEfficiency === undefined)
    return {
      house_voltage_v: volts,
      status: 'unresolved' as const,
      issue: 'Selected charger needs a verified single-path efficiency basis.',
      selection: seedSelection,
    };
  const controlInput = input.charging_control;
  const control = controlInput && {
    version: controlInput.version,
    bank_id: 'storage',
    assumption_id: controlInput.assumption_id,
    coordination: controlInput.coordination,
    load_step_response: controlInput.load_step_response,
    bms_response: controlInput.bms_response,
    sources: [
      {
        source_id: input.source.id,
        voltage_target_v: volts,
        stage: 'bulk' as const,
        reverse_current_blocking: controlInput.reverse_current_blocking,
      },
    ],
    intervals: [],
  };

  const demand = [];
  for (const point of input.operating_cases) {
    const watts = loadBusPower(input, seedSelection, choices, point);
    if (watts === undefined)
      return {
        house_voltage_v: volts,
        status: 'unresolved' as const,
        issue: 'A selected conversion path lacks an applicable efficiency basis.',
        selection: seedSelection,
      };
    const sourceAvailable = Math.min(
      point.source_available_w,
      input.source.voltage_v * input.source.maximum_current_a,
    );
    const desired = sourceAvailable > 0 ? watts + volts * point.requested_charge_a : 0;
    const chargePort = charger?.ports?.find(
      (port) => port.id === charger.power_paths?.[0]?.to_port,
    );
    const maximum = (value: number | { max: number } | null | undefined) =>
      typeof value === 'number' ? value : value?.max;
    const outputA = maximum(chargePort?.current_a);
    const capacityW = Math.min(
      maximum(chargePort?.power_w) ?? Infinity,
      outputA === undefined ? Infinity : outputA * volts,
    );
    const chargeOutput = Math.min(desired, sourceAvailable * chargerEfficiency, capacityW);
    const charge = evaluateChargingBus({
      bus_voltage_v: volts,
      source_available_w: sourceAvailable * chargerEfficiency,
      source_dispatched_w: chargeOutput,
      load_bus_w: watts,
      battery_current_limit_a: point.requested_charge_a,
      ...(input.storage.operation
        ? { charge_enabled: input.storage.operation.charge_enabled }
        : {}),
      ...(control ? { control } : {}),
      active_source_ids: sourceAvailable > 0 ? [input.source.id] : [],
    });
    const row: DcDemandCase = {
      id: point.id,
      hours: point.hours,
      active_load_ids: point.active_load_ids,
      load_bus_w: watts,
      source_available_w: sourceAvailable,
      requested_charge_a: point.requested_charge_a,
      charge_output_w: chargeOutput,
      charger_input_w: chargeOutput / chargerEfficiency,
      battery_current_a: (watts - chargeOutput) / volts,
    };
    const generation = generate(input, volts, point, chargeOutput);
    const selection = select(input, generation, fixed);
    const exact = exactChoices(selection, [], { selection: seedSelection, choices });
    if (!exact)
      return {
        house_voltage_v: volts,
        status: missingExactStatus(selection),
        issue: 'A required operating case has no exact product choice.',
        selection,
      };
    demand.push({
      row,
      charge,
      selection,
      choices: exact,
      shortfall: sourceAvailable > 0 && chargeOutput < desired,
    });
  }

  const template = demand[0]!;
  const fitting = fitDcDesign(
    input,
    template.selection,
    bindProductSelection(template.selection, template.choices),
    demand.map(({ row }) => row),
    choose,
  );
  if (!fitting.handoff)
    return {
      house_voltage_v: volts,
      status: fitting.status ?? ('unresolved' as const),
      issue: fitting.issue,
      selection: template.selection,
    };
  const { route_refinement, ...physicalHandoff } = fitting.handoff;
  const physical_configuration_digest = passportDigest({
    ...physicalHandoff,
    route_segments: route_refinement?.segments ?? [],
  });
  const scenarios = [];
  for (const item of demand) {
    const bound = bindProductSelection(item.selection, item.choices);
    const fitted = fitting.handoff;
    // Only owner provenance changes. The selected equipment, attachment
    // positions, wire pairs and protection are the actual same proposal.
    const wiring = fitted.route_refinement
      ? {
          ...fitted,
          route_refinement: {
            ...fitted.route_refinement,
            selection_digest: item.selection.result_digest,
            candidate_id: item.selection.input.candidate_id,
          },
        }
      : fitted;
    const batteryFn = bank.engineering_profile?.functional_model?.functions.find(
      (f) => f.kind === 'battery',
    );
    const chargeRole = 'charging.' + input.source.id;
    const chargeEdge = bound.input.architecture.power_topology.edges.find(
      (edge) => edge.kind === 'power_path' && edge.instance_id === chargeRole,
    );
    const chargerFn = charger?.engineering_profile?.functional_model?.functions.find(
      (f) => f.kind === 'charge_controller',
    );
    const discharge = item.row.battery_current_a >= 0;
    const functional: FunctionalEngineeringContext | undefined = (batteryFn || chargerFn) && {
      version: 'functional-engineering.v2',
      operating_point: 'electrical-operating-point.v1',
      uses: [
        ...(batteryFn
          ? [
              {
                id: 'designed-storage-duty',
                instance_id: 'storage',
                function_id: batteryFn.id,
                mode: discharge ? 'discharge' : 'charge',
                direction: discharge ? ('forward' as const) : ('reverse' as const),
                input_voltage_v: volts,
                output_voltage_v: volts,
                current_a: Math.abs(item.row.battery_current_a),
                series_count: 1,
                parallel_count: 1,
                battery_source_protection_binding_id: 'storage.dc',
                ...(input.storage.operation
                  ? {
                      temperature_c: input.storage.operation.cell_temperature_c,
                      temperature_point: 'battery_cell' as const,
                      bms_state: {
                        charge_enabled: input.storage.operation.charge_enabled,
                        discharge_enabled: input.storage.operation.discharge_enabled,
                      },
                    }
                  : {}),
                conditions: [],
              },
            ]
          : []),
        ...(chargerFn && chargeEdge?.kind === 'power_path'
          ? [
              {
                id: 'designed-charge-operation',
                instance_id: chargeRole,
                function_id: chargerFn.id,
                power_path_id: chargeEdge.power_path_id,
                mode: 'charge',
                direction: 'forward' as const,
                input_voltage_v: input.source.voltage_v,
                output_voltage_v: volts,
                output_power_w: item.row.charge_output_w,
                current_a: item.row.charge_output_w / volts,
                rating_basis: 'continuous' as const,
                ...(controlInput && bank.battery?.chemistry
                  ? {
                      charger_settings: {
                        chemistry: bank.battery.chemistry,
                        max_voltage_v: volts,
                        max_current_a: Math.max(
                          ...demand.map(({ row }) => row.charge_output_w / volts),
                        ),
                        equalization: controlInput.equalization,
                        temperature_compensation: controlInput.temperature_compensation,
                      },
                    }
                  : {}),
                ...(() => {
                  const configured =
                    charger?.engineering_profile?.source_specification?.facts.filter(
                      (fact) =>
                        fact.quantity === 'self_consumption' &&
                        fact.normalized.unit === 'W' &&
                        fact.conditions.length === 0 &&
                        fact.unresolved_conditions.length === 0 &&
                        ['operating', 'continuous', 'absolute'].includes(fact.basis),
                    );
                  const watts =
                    configured?.length === 1 ? configured[0]!.normalized.value : undefined;
                  return item.row.charge_output_w === 0 && typeof watts === 'number'
                    ? { baseline_input_power_w: watts }
                    : {};
                })(),
                efficiency_assumption: {
                  fraction: chargerEfficiency,
                  rationale: 'Verified selected single-path conversion efficiency',
                },
                conditions: [],
              },
            ]
          : []),
      ],
    };
    const recommendation = evaluateRecommendation({
      schema_version: '1.0.0',
      sources: [
        {
          selection: item.selection,
          handoff: {
            fitted_wiring: wiring,
            ...(functional ? { functional_engineering: functional } : {}),
          },
        },
      ],
      construction: {
        mode: 'explicit',
        choices: [
          {
            selection_digest: item.selection.result_digest,
            bindings: item.choices,
          },
        ],
      },
      preference: input.preference,
      context: input.recommendation_context,
    });
    const passport = recommendation.options[0]!.passport;
    const normative = passport.decisions.filter((d) => d.code === 'project_default_missing');
    const physical = passport.decisions.filter((d) => d.code !== 'project_default_missing');
    const attachmentStates = fitting.attachment_decisions.map((row) => row.status);
    // The branch event is evaluated by the existing circuit consumer. The
    // common scalar event has no independent feeder/converter-side waveform.
    const timedEnvelope =
      input.installation.startup.kind === 'single_event'
        ? ('unresolved' as const)
        : ('steady_only' as const);
    const undersized = fitting.proposed.some((wire) => wire.adequate === false);
    const unknownWire = fitting.proposed.some((wire) => wire.adequate === undefined);
    const physicalStatus =
      undersized ||
      attachmentStates.includes('blocked') ||
      physical.some((d) => d.status === 'blocked')
        ? ('blocked' as const)
        : !fitting.envelope_declared ||
            timedEnvelope === 'unresolved' ||
            unknownWire ||
            attachmentStates.includes('unresolved') ||
            physical.some((d) => d.status === 'unresolved')
          ? ('unresolved' as const)
          : ('satisfied' as const);
    // Keep the broader installed passport and all unresolved decisions. The
    // proposal's physical scope separately reports the independently evaluated
    // engineering facts while jurisdiction/authority remains an open task.
    scenarios.push({
      demand: item.row,
      physical_configuration_digest,
      charging: item.charge,
      shortfall: item.shortfall,
      proposed: fitting.proposed,
      attachment_decisions: fitting.attachment_decisions,
      timed_envelope_status: timedEnvelope,
      operating_envelope_status: fitting.envelope_declared
        ? ('established' as const)
        : ('unresolved' as const),
      physical_status: physicalStatus,
      pending_normative_decision_ids: normative.map((d) => d.id),
      recommendation,
    });
  }
  let time = 0;
  const slices: OperationalSlice[] = scenarios.map((scenario) => {
    const start_h = time;
    time += scenario.demand.hours;
    const electrical = scenario.physical_status;
    const states = [
      electrical,
      scenario.charging.status,
      ...(scenario.shortfall ? ['blocked' as const] : []),
    ];
    return {
      start_h,
      end_h: time,
      load_bus_w: scenario.demand.load_bus_w,
      source_bus_w: scenario.demand.charge_output_w,
      charge_limit_a: scenario.demand.requested_charge_a,
      mandatory: states.includes('blocked')
        ? 'blocked'
        : states.includes('unresolved')
          ? 'unresolved'
          : 'satisfied',
      causes: [],
      trace: scenario.demand.id,
    };
  });
  const nominal = hasCurrentCanonicalVerification(bank)
    ? bank.battery?.nominal_energy_wh
    : undefined;
  const energy = simulateEnergyTrajectory(slices, {
    ...(typeof nominal === 'number' ? { nominal_wh: nominal } : {}),
    initial_soc: input.storage.initial_soc,
    minimum_soc: input.storage.minimum_soc,
    maximum_soc: input.storage.maximum_soc,
    usable_fraction: input.storage.usable_fraction,
    charge_efficiency: input.storage.charge_efficiency,
    discharge_efficiency: input.storage.discharge_efficiency,
    ...(input.storage.acceptance ? { acceptance: [...input.storage.acceptance] } : {}),
    voltage_v: volts,
  });
  const status: 'blocked' | 'unresolved' | 'satisfied' =
    slices.some((s) => s.mandatory === 'blocked') || energy?.steps.some((s) => s.unserved_wh > 0)
      ? 'blocked'
      : !energy.complete ||
          energy.curtailed_wh > 0 ||
          slices.some((s) => s.mandatory !== 'satisfied')
        ? 'unresolved'
        : 'satisfied';
  return { house_voltage_v: volts, status, physical_configuration_digest, scenarios, energy };
}

/** Portable producer for a proposed DC design. Phase 6 continues to own
 * recommendation, and its passports independently evaluate the emitted graph. */
export function designDcSystems(request: DcDesignInput) {
  assertRecommendationSchema(request, 'dcDesign');
  const input = JSON.parse(serializePassportValue(request)) as DcDesignInput;
  validate(input);
  const candidates = [...input.house_voltages_v]
    .sort((a, b) => a - b)
    .map((v) => evaluateVoltage(input, v));
  const body = {
    schema_version: 'dc-system-design-result.v2' as const,
    stage: 'proposed_design' as const,
    catalog_scope: input.catalog.every((record) => record.source_type === 'synthetic')
      ? ('synthetic_catalog' as const)
      : input.catalog.some((record) => record.source_type === 'synthetic')
        ? ('mixed_catalog' as const)
        : ('canonical_catalog' as const),
    assertion_scope: 'dc-electrical-and-storage-design' as const,
    installation_safety: 'not_evaluated' as const,
    input,
    candidates,
  };
  return { ...body, result_digest: passportDigest(body) };
}

export type DcDesignResult = ReturnType<typeof designDcSystems>;

export function serializeDcDesign(result: DcDesignResult): string {
  if (result.schema_version !== 'dc-system-design-result.v2')
    throw new TypeError('Unsupported DC design result schema version.');
  const reconstruction = designDcSystems(result.input);
  if (serializePassportValue(result) !== serializePassportValue(reconstruction))
    throw new TypeError('DC system design does not reproduce from its exact input.');
  return serializePassportValue(reconstruction);
}

export function parseDcDesign(json: string): DcDesignResult {
  const result = JSON.parse(json) as DcDesignResult;
  if (result?.schema_version !== 'dc-system-design-result.v2')
    throw new TypeError('Unsupported DC design result schema version.');
  return JSON.parse(serializeDcDesign(result)) as DcDesignResult;
}
