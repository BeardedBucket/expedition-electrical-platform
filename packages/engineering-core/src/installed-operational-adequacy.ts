import { functionalUsesForPath, functionalUseSupportsPath } from './functional-path-use.js';
import { evaluateCanonicalBatteryChargeAcceptance } from './canonical-battery-charge.js';
import { evaluateChargingBus } from './charging-control.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { EngineeringEvaluationContext } from './evaluation-authority.js';
import type { ProjectPolicyAuthority } from './project-policy-authority.js';
import type {
  EngineeringPassport,
  PassportStatus,
  WholeSystemEvaluationInput,
} from './engineering-passport-contracts.js';
import { createInstalledSystemContext, statusOf } from './installed-system-context.js';
import { evaluateInstalledPowerTopology } from './installed-power-evaluation.js';
import { evaluateInstalledBatteryBanks } from './installed-energy-evaluation.js';
import { scopedFunctionalCheckStatus } from './functional-engineering-evaluation.js';
import { evaluateFunctionalEngineering } from './functional-engineering-evaluation.js';
import { qualifyEngineeringProperty } from './qualified-engineering-properties.js';
import { passportDigest } from './portable-json.js';
import {
  operationalBoundaries,
  operationalLoadMode,
  validateOperationalPlan,
  simulateEnergyTrajectory,
  type OperationalSlice,
  type OperationalCause,
  type OperationalAdequacy,
} from './operational-plan.js';
type Mutable<T> = T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
type Evaluate = (
  i: WholeSystemEvaluationInput,
  c: readonly ComponentLibraryRecord[],
  e?: EngineeringEvaluationContext,
  projectPolicyAuthority?: ProjectPolicyAuthority,
) => EngineeringPassport;
const cause = (
  code: OperationalCause['code'],
  owner: OperationalCause['owner'],
  subject: string,
  input: string,
  explanation: string,
): OperationalCause => ({ code, owner, subject, input, explanation });
/** Scheduler owns clones/dispatch; the ordinary installed power and functional
 * consumers own path ratings, conversions and authority. The injected callback
 * is the same production evaluator with the plan removed: no alternate engine. */
/** Exact physical point authoring shared by requested envelopes and actual
 * charge/taper/curtailment subintervals. It operates only on scheduler-owned
 * clones and delegates all conversion and shared-route arithmetic to Phase3. */
function reconcileOperationalPoint(
  point: Mutable<WholeSystemEvaluationInput>,
  bankId: string | undefined,
  bankInstance: string | undefined,
  catalog: readonly ComponentLibraryRecord[],
  authority: EngineeringEvaluationContext | undefined,
  projectPolicyAuthority: ProjectPolicyAuthority | undefined,
) {
  const uses = point.requirements.functional_engineering?.uses ?? [];
  const allInstances = point.architecture.installation.component_instances ?? [];
  const recordFor = (id: string) =>
    catalog.find((r) => r.id === allInstances.find((i) => i.id === id)?.component_id);
  const planning = createInstalledSystemContext(point, catalog, authority, projectPolicyAuthority);
  evaluateInstalledPowerTopology(planning);
  for (const d of planning.decisions.filter((d) => d.id.startsWith('operating-dispatch:'))) {
    const v = d.inputs as {
      instance_id: string;
      required_output_w: number | null;
      edge_id: string;
    };
    const edge = point.architecture.power_topology.edges.find((e) => e.id === v.edge_id);
    const u =
      edge?.kind === 'power_path'
        ? functionalUsesForPath(
            uses.filter((u) => u.instance_id === v.instance_id),
            recordFor(v.instance_id)!,
            edge.power_path_id,
          )[0]
        : undefined;
    if (u && v.required_output_w === null) {
      // An incomplete schedule cannot inherit a previous operating point's
      // demand and create a false overload. Missing remains missing downstream.
      delete u.output_power_w;
      delete u.current_a;
    }
    if (u && v.required_output_w !== null) {
      u.output_power_w = v.required_output_w;
      const r = recordFor(u.instance_id),
        kind = r?.engineering_profile?.functional_model?.functions.find(
          (f) => f.id === u.function_id,
        )?.kind;
      if (u.output_voltage_v !== undefined) {
        if (
          kind === 'inverter_charger' &&
          ['inversion', 'inverting', 'bypass'].includes(u.mode ?? '')
        ) {
          if (u.apparent_power_va !== undefined)
            u.current_a = u.apparent_power_va / u.output_voltage_v;
          else delete u.current_a;
        } else u.current_a = u.output_power_w / u.output_voltage_v;
      }
    }
  }
  // Input-current budgets for two simultaneous paths on one physical AC
  // device use each path's loss-inclusive own input exactly once. The ordinary
  // shared-inventory consumer still has to establish complete source coverage.
  for (const u of uses.filter((u) => u.mode === 'charging' || u.mode === 'bypass')) {
    const others = uses.filter(
      (v) => v.instance_id === u.instance_id && v.function_id === u.function_id && v.id !== u.id,
    );
    if (others.length !== 1 || !u.power_path_id || !others[0]!.power_path_id) continue;
    const v = others[0]!,
      eta = v.efficiency_assumption?.fraction;
    const own =
      v.output_power_w !== undefined &&
      v.input_voltage_v !== undefined &&
      v.input_power_factor !== undefined &&
      eta !== undefined
        ? v.output_power_w / eta / (v.input_voltage_v * v.input_power_factor)
        : undefined;
    if (own === undefined) continue;
    if (u.mode === 'charging' && v.mode === 'bypass') u.bypass_load_a = own;
    if (u.mode === 'bypass' && v.mode === 'charging') u.charger_input_a = own;
  }
  const balance = planning.decisions.find((d) => d.id === 'operating-bank-balance:' + bankId)
    ?.inputs as
    | {
        outgoing_w: (number | null)[];
        incoming_w: (number | null)[];
        net_required_w: number | null;
      }
    | undefined;
  const batteryUse = uses.find((u) => u.instance_id === bankInstance);
  if (batteryUse && balance?.net_required_w !== null && balance?.net_required_w !== undefined) {
    const net = balance.net_required_w;
    batteryUse.direction = net < 0 ? 'reverse' : 'forward';
    batteryUse.mode = net < 0 ? 'charge' : 'discharge';
    const v = net < 0 ? batteryUse.input_voltage_v : batteryUse.output_voltage_v;
    if (v !== undefined) batteryUse.current_a = Math.abs(net) / v;
  }
  if (batteryUse && (balance?.net_required_w === null || balance?.net_required_w === undefined))
    delete batteryUse.current_a;
  for (const c of point.requirements.functional_engineering?.connections ?? [])
    if (c.kind === 'measurement') {
      const from = uses.find((u) => u.id === c.from_use_id),
        to = uses.find((u) => u.id === c.to_use_id);
      if (from?.current_a !== undefined && from.direction && to && c.measurement_polarity) {
        to.measured_current_a =
          from.current_a *
          (from.direction === 'reverse' ? -1 : 1) *
          (c.measurement_polarity === 'negative_forward' ? -1 : 1);
        const d = evaluateFunctionalEngineering(
          point.requirements.functional_engineering!,
          allInstances,
          catalog,
          authority,
        ).calculations.find((d) => d.id === to.id + '.shunt_drop');
        if (d) to.measured_drop_mv = d.value;
      }
    }

  return { planning, balance };
}
export function evaluateOperationalInstalledSystem(
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
  authority: EngineeringEvaluationContext | undefined,
  evaluate: Evaluate,
  projectPolicyAuthority?: ProjectPolicyAuthority,
): EngineeringPassport {
  const p = structuredClone(input.requirements.operational_plan!);
  validateOperationalPlan(p);
  if (p.charging_control && !p.assumption_ids.includes(p.charging_control.assumption_id))
    throw Error('Charging control requires its explicit installed-design assumption');
  const missing: OperationalCause[] = [];
  for (const id of p.assumption_ids)
    if (!input.assumptions.some((a) => a.id === id))
      throw Error('Operational plan cites missing assumption');
  const base = structuredClone(input) as Mutable<WholeSystemEvaluationInput>;
  delete base.requirements.operational_plan;
  if (!base.requirements.operating_point)
    throw Error('Operational plan requires explicit physical operating-point template');
  const demands = base.requirements.project_demands ?? [];
  if (
    p.loads.some(
      (l) => !demands.some((d) => d.id === 'demand.' + l.load_id || d.id === l.load_id),
    ) ||
    demands.some((d) => !p.loads.some((l) => d.id === 'demand.' + l.load_id || d.id === l.load_id))
  )
    throw Error('Operational loads must match every exact demand endpoint');
  const allInstances = base.architecture.installation.component_instances ?? [];
  const recordFor = (id: string) =>
    catalog.find((r) => r.id === allInstances.find((i) => i.id === id)?.component_id);
  const functional = base.requirements.functional_engineering;
  if (!functional)
    missing.push(
      cause(
        'installed_context_missing',
        'installer',
        p.id,
        'functional_engineering',
        'Exact physical function/use inputs are required for dynamic dispatch',
      ),
    );
  const times = operationalBoundaries(p),
    slices: OperationalSlice[] = [],
    proofs: EngineeringPassport[] = [],
    sourceRates: number[] = [];
  const peakWindows = new Map<string, { start_h: number; end_h: number }>();
  const baselines = p.device_baselines;
  for (const i of allInstances) {
    const r = recordFor(i.id);
    if (r?.engineering_profile?.functional_model?.functions.every((f) => f.kind === 'pv_source'))
      continue;
    if (!baselines.some((b) => b.role_id === i.id))
      missing.push(
        cause(
          'manufacturer_fact_missing',
          'manufacturer_review',
          i.id,
          'idle_or_internal_consumption',
          'A source-qualified baseline or explicitly hypothetical effective loss assumption is required; missing idle is not zero',
        ),
      );
  }
  for (const b of baselines) {
    if (!allInstances.some((i) => i.id === b.role_id))
      throw Error('Baseline references unknown physical role');
    if (!input.assumptions.some((a) => a.id === b.assumption_id))
      throw Error('Baseline assumption absent');
    if (
      b.domain_id === undefined ||
      !base.architecture.power_topology.domains.some((d) => d.id === b.domain_id)
    )
      missing.push(
        cause(
          'installed_context_missing',
          'installer',
          b.role_id,
          'baseline_domain',
          'Baseline must name its actual supply domain; no implicit house/source allocation',
        ),
      );
    if (b.power_w === undefined)
      missing.push(
        cause(
          'manufacturer_fact_missing',
          'manufacturer_review',
          b.role_id,
          'idle_power_w',
          'Selected baseline has no qualified or hypothetical power',
        ),
      );
  }
  const baselineKnown =
    baselines.every((b) => b.power_w !== undefined && b.domain_id !== undefined) && !missing.length;
  for (const e of p.exclusions ?? [])
    if (!input.assumptions.some((a) => a.id === e.assumption_id))
      throw Error('Exclusion assumption absent');
  const initialContext = createInstalledSystemContext(
    base,
    catalog,
    authority,
    projectPolicyAuthority,
  );
  evaluateInstalledBatteryBanks(initialContext);
  const bank = base.requirements.battery_banks.find((b) => b.id === p.battery?.bank_id);
  const bankComponent = bank ? initialContext.componentFor(bank.instance_id) : undefined;
  if (base.requirements.battery_banks.length !== 1 || !bank)
    missing.push(
      cause(
        'topology_missing',
        'installer',
        p.id,
        'one_selected_storage_bank',
        'This bounded dispatch contract requires exactly one explicitly selected bank; no bank is invented or summed',
      ),
    );
  const bankCalc = bank
    ? initialContext.calculations.find((c) => c.id === 'bank:' + bank.id)
    : undefined;
  const nominal = (bankCalc?.output as { nominal_energy_wh?: number } | undefined)
    ?.nominal_energy_wh;
  if (nominal === undefined)
    missing.push(
      cause(
        'source_authority_pending',
        'manufacturer_review',
        bank?.instance_id ?? 'storage',
        'nominal_energy_wh',
        'Exact canonical bank arithmetic is withheld or absent',
      ),
    );
  const sourceMetrics: OperationalAdequacy['source_metrics'] = [];
  const capabilityBounds: OperationalAdequacy['capability_bounds'] = [];
  for (let n = 0; n < times.length - 1; n++) {
    const start = times[n]!,
      end = times[n + 1]!,
      time = (start + end) / 2,
      localCauses: OperationalCause[] = [];
    const controlState = p.charging_control?.intervals.find(
      (s) => time >= s.start_h && time < s.end_h,
    );
    const point = structuredClone(base),
      uses = point.requirements.functional_engineering?.uses ?? [];
    const controlledBank = uses.find((u) => u.instance_id === bank?.instance_id);
    if (controlledBank?.bms_state && controlState?.charge_enabled !== undefined)
      controlledBank.bms_state.charge_enabled = controlState.charge_enabled;
    // Time-qualified predicate IDs permit explicit sandbox nomination of each
    // exact mode/fact set without broadening or changing the authority contract.
    const prefix = 'operational.' + n + '.';
    // Opt in with typed exact canonical path IDs, never an identifier prefix or
    // prose test. This also keeps historical non-plan point traces unchanged.
    for (const u of uses) {
      const r = recordFor(u.instance_id);
      const paths = r?.power_paths?.filter(
        (path) =>
          functionalUseSupportsPath(u, r, path.id) &&
          r.engineering_profile?.functional_model?.functions
            .find((f) => f.id === u.function_id)
            ?.interfaces.some((i) => i.port_id === path.from_port),
      );
      if (u.power_path_id === undefined && paths?.length === 1) u.power_path_id = paths[0]!.id;
    }
    const originalUseIds = new Map(uses.map((u) => [u.id, prefix + u.id]));
    for (const u of uses) u.id = originalUseIds.get(u.id)!;
    for (const a of point.requirements.functional_engineering?.arrays ?? []) {
      a.id = prefix + a.id;
      if (a.controller_use_id !== null)
        a.controller_use_id = originalUseIds.get(a.controller_use_id)!;
    }
    for (const c of point.requirements.functional_engineering?.connections ?? []) {
      c.id = prefix + c.id;
      c.from_use_id = originalUseIds.get(c.from_use_id)!;
      c.to_use_id = originalUseIds.get(c.to_use_id)!;
    }
    for (const u of uses) {
      const b = baselines.find((b) => b.role_id === u.instance_id);
      if (b?.power_w !== undefined) u.baseline_input_power_w = b.power_w;
    }
    for (const u of uses) {
      u.rating_basis = 'continuous';
      delete u.duration_s;
      delete u.duty_history;
    }
    const startupByUse = new Map<
      string,
      {
        start_h: number;
        end_h: number;
        recovery_s?: number;
        recovery_fraction?: number;
        owners: number;
      }
    >();
    const loads = p.loads.map((l) => ({ id: l.load_id, ...operationalLoadMode(l, time) }));
    const acBudgets = new Map<string, { real_w: number; va: number; complete: boolean }>();
    let explicitConflict = false;
    for (const e of p.exclusions ?? []) {
      const active = loads.filter((l) => e.load_ids.includes(l.id) && (l.power_w ?? 0) > 0);
      if (active.length > e.maximum_active) {
        explicitConflict = true;
        localCauses.push(
          cause(
            'mandatory_mismatch',
            'user',
            e.id,
            'simultaneous_loads',
            'Declared exclusivity/interlock is contradicted by these operating intervals',
          ),
        );
      }
    }
    for (const l of loads) {
      const d = point.requirements.project_demands!.find(
        (d) => d.id === 'demand.' + l.id || d.id === l.id,
      )!;
      if (l.power_w === undefined)
        localCauses.push(
          cause(
            'scenario_missing',
            'user',
            l.id,
            'mode_power_and_idle',
            'Complete load-mode schedule is needed; unlisted time is unknown, not off',
          ),
        );
      if (l.power_w !== undefined) d.required_power_w = l.power_w;
      else delete d.required_power_w;
      for (const route of point.requirements.supplies.filter((s) => s.to === d.id)) {
        if (l.power_w !== undefined) route.required_power_w = l.power_w;
        else delete route.required_power_w;
      }
      const route = point.requirements.supplies.find((s) => s.to === d.id);
      const path = route?.edge_ids
        .map((id) => point.architecture.power_topology.edges.find((e) => e.id === id))
        .filter((e) => e?.kind === 'power_path')
        .at(-1);
      const u =
        path && path.kind === 'power_path'
          ? uses.find((u) => u.instance_id === path.instance_id)
          : undefined;
      if (
        u &&
        path?.kind === 'power_path' &&
        recordFor(u.instance_id)?.engineering_profile?.functional_model?.functions.find(
          (f) => f.id === u.function_id,
        )?.kind === 'inverter_charger'
      ) {
        const total = acBudgets.get(u.id) ?? { real_w: 0, va: 0, complete: true };
        const va =
          l.apparent_power_va ??
          (l.power_w !== undefined && l.mode?.power_factor !== undefined
            ? l.power_w / l.mode.power_factor
            : undefined);
        if (va === undefined || l.power_w === undefined) total.complete = false;
        else {
          total.va += va;
          total.real_w += l.power_w;
        }
        acBudgets.set(u.id, total);
      }
      if (u) {
        if (l.apparent_power_va !== undefined) u.apparent_power_va = l.apparent_power_va;
        else delete u.apparent_power_va;
        if (l.mode?.power_factor !== undefined) u.power_factor = l.mode.power_factor;
      }
    }
    for (const l of loads.filter((l) => l.starting)) {
      const demand = point.requirements.project_demands!.find(
        (d) => d.id === 'demand.' + l.id || d.id === l.id,
      )!;
      const route = point.requirements.supplies.find((s) => s.to === demand.id);
      for (const path of route?.edge_ids
        .map((id) => point.architecture.power_topology.edges.find((e) => e.id === id))
        .filter((e) => e?.kind === 'power_path') ?? []) {
        if (path?.kind !== 'power_path') continue;
        const selected = functionalUsesForPath(
          uses.filter((u) => u.instance_id === path.instance_id),
          recordFor(path.instance_id)!,
          path.power_path_id,
        );
        for (const u of selected) {
          const owners = point.requirements.supplies.filter(
            (s) =>
              p.loads.some((l) => s.to === 'demand.' + l.load_id || s.to === l.load_id) &&
              s.edge_ids.includes(path.id),
          ).length;
          const old = startupByUse.get(u.id);
          startupByUse.set(u.id, {
            start_h: Math.min(old?.start_h ?? l.started_at_h!, l.started_at_h!),
            end_h: Math.max(old?.end_h ?? 0, l.startup_end_h!),
            recovery_s: l.mode!.startup!.recovery_s,
            recovery_fraction: l.mode!.startup!.recovery_fraction,
            owners,
          });
        }
      }
    }
    for (const [id, startup] of startupByUse) {
      const u = uses.find((u) => u.id === id)!;
      const key = u.instance_id + ':' + u.function_id + ':' + (u.power_path_id ?? '');
      const previous = peakWindows.get(key);
      // Adjacent startup events on one physical path form one continuous peak
      // occupancy. A different load starting does not reset the duty timer.
      const began =
        previous && previous.end_h >= start
          ? Math.min(previous.start_h, startup.start_h)
          : startup.start_h;
      peakWindows.set(key, { start_h: began, end_h: startup.end_h });
      u.rating_basis = 'peak';
      u.duration_s = (startup.end_h - began) * 3600;
      const duty = recordFor(u.instance_id)?.engineering_profile?.functional_model?.functions.find(
        (f) => f.id === u.function_id,
      )?.peak_duty;
      const required = duty?.recovery_alternatives.length
        ? Math.max(...duty.recovery_alternatives.map((a) => a.minimum_duration_s))
        : undefined;
      if (required !== undefined && began - required / 3600 >= 0) {
        const before = slices.filter((s) => s.end_h > began - required / 3600 && s.start_h < began);
        let fraction = 0,
          known = before.length > 0;
        for (const s of before) {
          const trace = s.trace as {
            operating_input: Mutable<WholeSystemEvaluationInput>;
            functional_engineering?: ReturnType<typeof evaluateFunctionalEngineering>;
          };
          const old = trace.operating_input.requirements.functional_engineering?.uses.find(
            (v) => v.instance_id === u.instance_id && v.function_id === u.function_id,
          );
          const c = trace.functional_engineering?.checks.find(
              (c) => c.id === old?.id + '.real_power',
            ),
            limit = (c?.inputs as { source?: number } | undefined)?.source;
          if (old?.output_power_w === undefined || typeof limit !== 'number' || limit <= 0)
            known = false;
          else fraction = Math.max(fraction, old.output_power_w / limit);
        }
        if (known) u.duty_history = { duration_s: required, fraction_of_continuous: fraction };
      } else if (
        startup.owners === 1 &&
        startup.recovery_s !== undefined &&
        startup.recovery_fraction !== undefined
      ) {
        u.duty_history = {
          duration_s: startup.recovery_s,
          fraction_of_continuous: startup.recovery_fraction,
        };
      }
    }
    for (const [id, budget] of acBudgets) {
      const u = uses.find((u) => u.id === id)!;
      if (budget.complete) {
        u.apparent_power_va = budget.va;
        if (budget.va > 0) u.power_factor = budget.real_w / budget.va;
        if (u.output_voltage_v !== undefined) {
          u.current_a = budget.va / u.output_voltage_v;
          if (u.ac_loads?.length === 1) u.ac_loads[0]!.current_a = u.current_a;
        }
      } else {
        delete u.apparent_power_va;
        delete u.current_a;
      }
    }
    for (const source of p.sources) {
      const route = point.requirements.supplies.find((s) => s.id === 'charge.' + source.source_id);
      const period = source.repeat_hours === undefined ? time : time % source.repeat_hours;
      const window = source.intervals.find((w) => period >= w.start_h && period < w.end_h);
      if (!route) {
        localCauses.push(
          cause(
            'topology_missing',
            'installer',
            source.source_id,
            'bound_charging_path',
            'Availability or an engine/generator nameplate is not a connected charger',
          ),
        );
        continue;
      }
      const edge = route.edge_ids
        .map((id) => point.architecture.power_topology.edges.find((e) => e.id === id))
        .find((e) => e?.kind === 'power_path');
      const u =
        edge && edge.kind === 'power_path'
          ? functionalUsesForPath(
              uses.filter((u) => u.instance_id === edge.instance_id),
              recordFor(edge.instance_id)!,
              edge.power_path_id,
            )[0]
          : undefined;
      let inputPower = window?.input_power_w;
      let nameplate: number | undefined;
      if (!window && source.outside_windows === 'unavailable') inputPower = 0;
      if (window?.stc_fraction !== undefined) {
        let stc = 0,
          known = true;
        const a = point.requirements.functional_engineering?.arrays?.find(
            (a) => a.id === prefix + source.array_id,
          ),
          members = a?.strings.flatMap((s) => s.module_instance_ids) ?? [];
        if (!members.length || new Set(members).size !== members.length) known = false;
        for (const id of members) {
          const r = recordFor(id),
            fs =
              r?.engineering_profile?.source_specification?.facts.filter(
                (f) =>
                  f.quantity === 'pv_pmax' && qualifyEngineeringProperty(f, 'functional-v1').typed,
              ) ?? [];
          if (
            !r ||
            fs.length !== 1 ||
            typeof fs[0]!.normalized.value !== 'number' ||
            !initialContext.canUse(r, 'engineering_profile.source_specification.facts.' + fs[0]!.id)
          )
            known = false;
          else stc += fs[0]!.normalized.value;
        }
        if (known && source.derate_fraction !== undefined) {
          inputPower = stc * window.stc_fraction * source.derate_fraction;
          nameplate = stc;
        } else
          localCauses.push(
            cause(
              'manufacturer_fact_missing',
              'manufacturer_review',
              source.source_id,
              'complete_pv_nameplate_and_resource_derate',
              'All exact modules, source-qualified STC facts and explicit derate are needed; STC is not daily harvest',
            ),
          );
      }
      if (inputPower === undefined)
        localCauses.push(
          cause(
            'scenario_missing',
            'user',
            source.source_id,
            'source_window_power',
            'Source resource/availability is not established',
          ),
        );
      const boundary = point.requirements.operating_point!.external_supplies.find(
        (b) => b.domain_id === route.from,
      );
      const resourceInput = inputPower;
      if (boundary && inputPower !== undefined) {
        boundary.power_limit_w = Math.min(boundary.power_limit_w, inputPower);
        // Availability is not a command to exceed the installed source budget.
        // Bound deliverable real power first; AC current additionally requires
        // this exact input PF, never an output PF or implicit unity.
        inputPower = Math.min(inputPower, boundary.power_limit_w);
        const domain = point.architecture.power_topology.domains.find(
          (d) => d.id === boundary.domain_id,
        );
        const factor = domain?.kind === 'ac' ? u?.input_power_factor : 1;
        if (factor !== undefined)
          inputPower = Math.min(inputPower, boundary.voltage_v * boundary.current_limit_a * factor);
      }
      if (inputPower !== undefined && source.kind !== 'solar')
        inputPower = Math.max(
          0,
          inputPower -
            baselines
              .filter((b) => b.domain_id === route.from)
              .reduce((n, b) => n + (b.power_w ?? 0), 0),
        );
      const eta = u?.efficiency_assumption?.fraction;
      let output =
        inputPower === 0
          ? 0
          : inputPower === undefined || eta === undefined
            ? undefined
            : inputPower * eta;
      if (inputPower !== 0 && eta === undefined)
        localCauses.push(
          cause(
            'installed_context_missing',
            'installer',
            source.source_id,
            'loaded_charger_efficiency',
            'No unity-efficiency default or source-nameplate to battery substitution',
          ),
        );
      const uncappedOutput = output;
      const regulator = p.charging_control?.sources.find((c) => c.source_id === source.source_id);
      if (
        p.version === 'operational-plan.v2' &&
        regulator &&
        u?.output_voltage_v !== undefined &&
        regulator.voltage_target_v < u.output_voltage_v
      ) {
        // A confirmed blocking path prevents the lower-voltage charger from
        // feeding a higher bus. Missing blocking evidence cannot become zero.
        output = regulator.reverse_current_blocking === 'confirmed' ? 0 : undefined;
      }
      if (u && output !== undefined) {
        u.output_power_w = output;
        if (u.output_voltage_v !== undefined) u.current_a = output / u.output_voltage_v;
        const f = evaluateFunctionalEngineering(
          point.requirements.functional_engineering!,
          allInstances,
          catalog,
          authority,
        );
        const c = f.checks.find(
          (c) => c.id === u.id + '.real_power' || c.id === u.id + '.charge_power',
        );
        const v = c?.inputs as { supported_power_w?: number; limit_w?: number } | undefined;
        const cap = v?.supported_power_w ?? v?.limit_w;
        const programmed =
          u.charger_settings && u.output_voltage_v !== undefined
            ? u.charger_settings.max_current_a * u.output_voltage_v
            : undefined;
        if (cap !== undefined) output = Math.min(output, cap);
        else if (output > 0)
          localCauses.push(
            cause(
              'manufacturer_fact_missing',
              'manufacturer_review',
              u.instance_id,
              'qualified_charger_output_limit',
              'Modeled resource energy remains conditional on the missing charging rating',
            ),
          );
        if (programmed !== undefined) output = Math.min(output, programmed);
        u.output_power_w = output;
        if (u.output_voltage_v !== undefined) u.current_a = output / u.output_voltage_v;
        // A supplied time resource varies power, not topology, voltage or source
        // grouping. The ordinary PV voltage/current/thermal checks remain mandatory.
      }
      sourceMetrics.push({
        source_id: source.source_id,
        start_h: start,
        end_h: end,
        kind: source.kind,
        ...(resourceInput === undefined ? {} : { resource_input_w: resourceInput }),
        ...(nameplate === undefined ? {} : { stc_w: nameplate }),
        ...(inputPower === undefined ? {} : { available_input_w: inputPower }),
        ...(uncappedOutput === undefined ? {} : { uncapped_bus_w: uncappedOutput }),
        ...(output === undefined ? {} : { allocated_bus_w: output }),
        ...(window?.stc_fraction !== undefined &&
        source.derate_fraction !== undefined &&
        eta !== undefined
          ? {
              linear_bus_wh_per_stc_w:
                window.stc_fraction * source.derate_fraction * eta * (end - start),
            }
          : {}),
        clipped:
          (uncappedOutput !== undefined && output !== undefined && uncappedOutput > output) ||
          (resourceInput !== undefined && inputPower !== undefined && resourceInput > inputPower),
      });
      if (output === undefined) delete route.required_power_w;
      else route.required_power_w = output;
    }
    for (const route of point.requirements.supplies.filter((s) => s.id.startsWith('charge.')))
      if (!p.sources.some((s) => 'charge.' + s.source_id === route.id)) {
        delete route.required_power_w;
        localCauses.push(
          cause(
            'scenario_missing',
            'user',
            route.id,
            'charging_schedule',
            'Missing charging availability cannot become zero or always-on',
          ),
        );
      }
    // Baselines are explicit house-side demand endpoints, so the existing bus
    // equation sees them exactly once. They never become invented product ports.
    for (const b of baselines) {
      if (
        b.power_w === undefined ||
        !point.architecture.power_topology.domains.some((d) => d.id === b.domain_id)
      )
        continue;
      const id = 'operational.baseline.' + b.role_id;
      point.requirements.project_demands!.push({
        id,
        domain_id: b.domain_id!,
        required_power_w: b.power_w,
        provenance: {
          requirement_id: p.id,
          pointer: '/device_baselines/' + b.role_id,
          assumption_ids: [b.assumption_id],
        },
      });
      const edgeId = id + '.wire';
      point.architecture.power_topology.edges.push({
        id: edgeId,
        kind: 'wire',
        from: b.domain_id!,
        to: id,
      });
      point.requirements.supplies.push({
        id,
        from: b.domain_id!,
        to: id,
        edge_ids: [edgeId],
        required_power_w: b.power_w,
      });
    }
    point.requirements.operating_point!.coincident_load_ids =
      point.requirements.project_demands!.map((d) => d.id);
    // Existing power-topology propagation computes physical conversion budgets.
    // The scheduler authors the matching actual output and battery current, never
    // accepts the caller's last-run current as proof of autonomy.
    const { balance } = reconcileOperationalPoint(
      point,
      p.battery?.bank_id,
      bank?.instance_id,
      catalog,
      authority,
      projectPolicyAuthority,
    );
    const baseline = baselineKnown ? baselines.reduce((n, b) => n + b.power_w!, 0) : undefined;
    const load =
      balance &&
      balance.outgoing_w.every((w) => w !== null) &&
      loads.every((l) => l.power_w !== undefined) &&
      baseline !== undefined
        ? balance.outgoing_w.reduce<number>((n, w) => n + w!, 0)
        : undefined;
    const generation =
      balance &&
      balance.incoming_w.every((w) => w !== null) &&
      !localCauses.some((c) =>
        [
          'bound_charging_path',
          'source_window_power',
          'complete_pv_nameplate_and_resource_derate',
          'loaded_charger_efficiency',
        ].includes(c.input),
      )
        ? balance.incoming_w.reduce<number>((n, w) => n + w!, 0)
        : undefined;
    const passport = evaluate(point, catalog, authority, projectPolicyAuthority);
    proofs.push(passport);
    for (const check of passport.functional_engineering?.checks ?? []) {
      const value = check.inputs as
        | {
            source?: number | { max?: number };
            actual?: number;
            actual_power_w?: number;
            supported_power_w?: number;
            limit_w?: number;
          }
        | undefined;
      const suffix = check.id.split('.').at(-1);
      if (
        !['real_power', 'charge_power', 'transfer_power', 'current', 'apparent_power'].includes(
          suffix ?? '',
        )
      )
        continue;
      const limit =
        typeof value?.source === 'number'
          ? value.source
          : (value?.source?.max ?? value?.supported_power_w ?? value?.limit_w);
      const u = uses.find((u) => u.id === check.subject);
      if (!u) continue;
      capabilityBounds.push({
        instance_id: u.instance_id,
        start_h: start,
        end_h: end,
        check_id: check.id,
        unit: suffix === 'current' ? 'A' : suffix === 'apparent_power' ? 'VA' : 'W',
        ...((value?.actual ?? value?.actual_power_w) !== undefined
          ? { actual: (value?.actual ?? value?.actual_power_w)! }
          : {}),
        ...(limit === undefined || limit === null ? {} : { qualified_limit: limit }),
        truth: check.truth,
        fact_ids: check.fact_ids,
      });
    }
    const failures = passport.decisions.filter((d) => d.status !== 'satisfied');
    for (const d of failures) {
      const f = passport.functional_engineering?.checks.find((f) => 'functional:' + f.id === d.id);
      if (d.status === 'blocked') {
        localCauses.push(cause('mandatory_mismatch', 'installer', d.id, d.code, d.message));
        continue;
      }
      if (f) {
        const raw = f.fact_ids.flatMap((id) =>
          catalog.flatMap((r) =>
            (r.engineering_profile?.source_specification?.facts ?? [])
              .filter((x) => x.id === id)
              .map((x) => ({ record: r, fact: x })),
          ),
        );
        const held = raw.filter(
          (x) => x.fact.unresolved_conditions.length || x.fact.scope?.restrictions.length,
        );
        if (f.authority?.kind === 'provisional_source')
          localCauses.push(
            cause(
              'source_authority_pending',
              'manufacturer_review',
              f.subject,
              f.id,
              'Exact source facts are not authorized in this evidence context',
            ),
          );
        for (const x of held)
          localCauses.push(
            cause(
              (
                x.fact.scope
                  ? x.fact.scope.restrictions.some(
                      (r) => r.reason === 'model_conflict' || r.reason === 'source_conflict',
                    )
                  : x.fact.unresolved_conditions.some((c) => /conflict|versus|reconcil/i.test(c))
              )
                ? 'manufacturer_fact_conflict'
                : 'manufacturer_fact_missing',
              'manufacturer_review',
              x.record.id,
              x.fact.id,
              [
                ...x.fact.unresolved_conditions,
                ...(x.fact.scope?.restrictions.map((r) => r.reason + ': ' + r.detail) ?? []),
              ].join('; ') +
                '; source ' +
                x.fact.source_id +
                ' ' +
                x.fact.context_digest +
                ' ' +
                x.fact.locator,
            ),
          );
        const values = f.inputs as
          | { actual?: unknown; source?: unknown; installation?: unknown; witness?: unknown }
          | undefined;
        if (values?.actual === null || values?.installation === null || values?.witness === null)
          localCauses.push(
            cause(
              'installed_context_missing',
              'installer',
              f.subject,
              f.id,
              'Exact installed input is absent: ' + f.reason,
            ),
          );
        if (f.id.endsWith('.terminals')) {
          localCauses.push(
            cause(
              'manufacturer_fact_missing',
              'manufacturer_review',
              f.subject,
              'source_terminal_pin_groups',
              'Published exact terminal/pin ownership is absent',
            ),
          );
          localCauses.push(
            cause(
              'installed_context_missing',
              'installer',
              f.subject,
              'fitted_wiring_protection',
              'Actual conductor, protective device and connection configuration is separate from source pinout',
            ),
          );
        }
        if (
          !held.length &&
          f.authority?.kind !== 'provisional_source' &&
          values?.actual !== null &&
          values?.installation !== null &&
          values?.witness !== null &&
          !f.id.endsWith('.terminals')
        )
          localCauses.push(
            cause(
              f.cause === 'SOURCE_NOT_ESTABLISHED' ||
                values?.source === null ||
                /inventory|grouping|source|rating|accuracy|qualification/i.test(f.reason)
                ? 'manufacturer_fact_missing'
                : 'installed_context_missing',
              f.cause === 'SOURCE_NOT_ESTABLISHED' ||
                values?.source === null ||
                /inventory|grouping|source|rating|accuracy|qualification/i.test(f.reason)
                ? 'manufacturer_review'
                : 'installer',
              f.subject,
              f.id,
              f.reason,
            ),
          );
      } else
        localCauses.push(
          cause(
            d.id.startsWith('inherited:') ? 'topology_missing' : 'installed_context_missing',
            'installer',
            d.id,
            d.code,
            d.message,
          ),
        );
    }
    const mandatory = explicitConflict ? 'blocked' : passport.result.status;
    slices.push({
      start_h: start,
      end_h: end,
      ...(load === undefined ? {} : { load_bus_w: load }),
      ...(generation === undefined ? {} : { source_bus_w: generation }),
      ...(p.version === 'operational-plan.v2' &&
      controlState &&
      (controlState.charge_enabled === false || controlState.battery_current_limit_a !== undefined)
        ? {
            charge_limit_a:
              controlState.charge_enabled === false ? 0 : controlState.battery_current_limit_a!,
          }
        : {}),
      mandatory,
      causes: localCauses,
      trace: {
        passport_digest: passport.passport_digest,
        decisions: passport.decisions,
        calculations: passport.calculations,
        ...(passport.functional_engineering
          ? { functional_engineering: passport.functional_engineering }
          : {}),
        operating_input: point,
      },
    });
    if (generation !== undefined && generation > 0) sourceRates.push(generation);
  }
  const store = {
    ...p.battery,
    nominal_wh: nominal,
    voltage_v: functional?.uses.find((u) => u.instance_id === bank?.instance_id)?.output_voltage_v,
  };
  // Available-source envelopes are not actual charge commands: SOC taper and
  // curtailment can reduce current. Integrate the requested mathematical plan,
  // then run every actual dispatched interval through the ordinary mandatory
  // evaluator. An unsafe available maximum does not condemn a safe dispatch;
  // actual unsafe load/wiring predicates still block the precise operation.
  const math = simulateEnergyTrajectory(
    slices.map((s) => ({ ...s, mandatory: 'satisfied' })),
    store,
  );
  const dispatched: OperationalAdequacy['dispatched_checks'] = [];
  if (math.complete)
    for (const [index, step] of math.steps.entries()) {
      const envelope = slices.find((s) => step.start_h >= s.start_h && step.end_h <= s.end_h)!;
      const point = structuredClone(
        (envelope.trace as { operating_input: Mutable<WholeSystemEvaluationInput> })
          .operating_input,
      );
      const prefix = 'dispatched.' + index + '.',
        map = new Map(
          (point.requirements.functional_engineering?.uses ?? []).map((u) => [u.id, prefix + u.id]),
        );
      for (const u of point.requirements.functional_engineering?.uses ?? []) u.id = map.get(u.id)!;
      for (const a of point.requirements.functional_engineering?.arrays ?? []) {
        a.id = prefix + a.id;
        if (a.controller_use_id !== null) a.controller_use_id = map.get(a.controller_use_id)!;
      }
      for (const c of point.requirements.functional_engineering?.connections ?? []) {
        c.id = prefix + c.id;
        c.from_use_id = map.get(c.from_use_id)!;
        c.to_use_id = map.get(c.to_use_id)!;
      }
      const ratio =
        step.generation_wh === 0
          ? 0
          : (step.generation_wh - step.curtailed_wh) / step.generation_wh;
      for (const route of point.requirements.supplies.filter((r) => r.id.startsWith('charge.')))
        if (route.required_power_w !== undefined) route.required_power_w *= ratio;
      reconcileOperationalPoint(
        point,
        p.battery?.bank_id,
        bank?.instance_id,
        catalog,
        authority,
        projectPolicyAuthority,
      );
      const proof = evaluate(point, catalog, authority, projectPolicyAuthority);
      const state = p.charging_control?.intervals.find(
        (s) => step.start_h >= s.start_h && step.end_h <= s.end_h,
      );
      const batteryPoint = point.requirements.functional_engineering?.uses.find(
        (u) => u.instance_id === bank?.instance_id,
      );
      const chargingPoint =
        p.version === 'operational-plan.v2' && p.sources.length
          ? {
              bus_voltage_v: batteryPoint?.input_voltage_v ?? batteryPoint?.output_voltage_v,
              source_available_w: envelope.source_bus_w,
              source_dispatched_w:
                (step.generation_wh - step.curtailed_wh) / (step.end_h - step.start_h),
              load_bus_w: envelope.load_bus_w,
              battery_current_limit_a: state?.battery_current_limit_a,
              charge_enabled: state?.charge_enabled ?? batteryPoint?.bms_state?.charge_enabled,
              control: p.charging_control,
              active_source_ids: sourceMetrics
                .filter(
                  (m) =>
                    m.start_h === envelope.start_h &&
                    m.end_h === envelope.end_h &&
                    m.allocated_bus_w !== undefined &&
                    m.allocated_bus_w > 0,
                )
                .map((m) => m.source_id),
            }
          : undefined;
      const chargingBus = chargingPoint ? evaluateChargingBus(chargingPoint) : undefined;
      // The bus establishes actual branch current and control only. Conditional
      // product acceptance must also resolve on that same point. Preserve the
      // independent fitted circuit and source protection decisions in proof.
      const acceptance =
        bank?.fitted_basis?.charge?.version === 'conditional-battery-charge.v1' &&
        bankComponent?.conditional_engineering?.kind === 'battery_bank' &&
        chargingPoint &&
        chargingBus &&
        chargingBus.battery_charge_a !== 0
          ? evaluateCanonicalBatteryChargeAcceptance({
              component: bankComponent,
              instanceId: bank.instance_id,
              selectedTopology: {
                seriesCount: bank.series_count,
                parallelCount: bank.parallel_count,
              },
              fittedBasis: point.assumptions.some(
                (a) => a.id === bank.fitted_basis?.assumption_id && a.statement.trim(),
              )
                ? bank.fitted_basis
                : undefined,
              operatingPoint: chargingPoint,
              chargingScenario: {
                scenarioId: p.id + '.dispatch.' + index,
                severity: 'PASS',
                code: 'charging_sources.pass',
                message:
                  'Available and dispatched source power use the production bank-side operating envelope.',
                batteryVoltageV: chargingPoint.bus_voltage_v,
                availableCapability: {
                  powerW: chargingPoint.source_available_w,
                  totalResolved: chargingPoint.source_available_w !== undefined,
                  sourceIds: chargingPoint.active_source_ids,
                },
                installedCapability: { totalResolved: false, sourceIds: [] },
                activeConfiguredCapability: { totalResolved: false, sourceIds: [] },
                contributingSources: [],
                inactiveSources: [],
                unresolvedSources: [],
                invalidSources: [],
                issues: [],
              },
            })
          : undefined;
      const acceptanceStatus: PassportStatus =
        acceptance?.severity === 'FAIL'
          ? 'blocked'
          : acceptance?.hardAcceptanceResolved
            ? 'satisfied'
            : 'unresolved';
      dispatched.push({
        start_h: step.start_h,
        end_h: step.end_h,
        mandatory: statusOf([
          proof.result.status,
          ...(chargingBus ? [chargingBus.status] : []),
          ...(acceptance ? [acceptanceStatus] : []),
        ]),
        trace: {
          passport_digest: proof.passport_digest,
          operating_input: point,
          decisions: proof.decisions,
          calculations: proof.calculations,
          ...(chargingBus ? { charging_bus: chargingBus } : {}),
          // Scalar APIs use optional undefined fields. The passport carries
          // only the populated fields in its strict portable JSON snapshot.
          ...(acceptance
            ? { conditional_battery_charge_acceptance: JSON.parse(JSON.stringify(acceptance)) }
            : {}),
          ...(proof.functional_engineering
            ? { functional_engineering: proof.functional_engineering }
            : {}),
        },
      });
    }
  const allCauses = [...missing, ...slices.flatMap((s) => s.causes), ...math.causes];
  const report: OperationalAdequacy = {
    version: 'operational-adequacy.v1',
    plan_id: p.id,
    scope: 'bounded-time-resolved-electrical-and-energy-model',
    evidence_authority: authority ? 'simulation_only' : 'canonical_or_withheld',
    mandatory: statusOf([
      ...(math.complete ? dispatched.map((s) => s.mandatory) : slices.map((s) => s.mandatory)),
      ...(slices.some((s) =>
        s.causes.some((c) => c.input === 'simultaneous_loads' && c.code === 'mandatory_mismatch'),
      )
        ? ['blocked' as const]
        : []),
    ]),
    mathematical_completeness: math.complete ? 'complete' : 'incomplete',
    conditions: p.assumption_ids,
    causes: allCauses,
    slices,
    trajectory: math.steps,
    dispatched_checks: dispatched,
    source_metrics: sourceMetrics,
    capability_bounds: capabilityBounds,
    goals: [],
    remedies: [],
    ...(math.complete
      ? {
          initial_wh: math.initial_wh,
          ending_wh: math.ending_wh,
          minimum_wh: math.minimum_wh,
          reserve_wh: math.reserve_wh,
          ending_soc: math.ending_soc,
          demand_bus_wh: math.demand_bus_wh,
          generation_bus_wh: math.generation_bus_wh,
          delivered_wh: math.delivered_wh,
          unserved_wh: math.unserved_wh,
          curtailed_wh: math.curtailed_wh,
          storage_loss_wh: math.storage_loss_wh,
          ...(math.first_reserve_h === undefined ? {} : { first_reserve_h: math.first_reserve_h }),
        }
      : {}),
  };
  if (slices.every((s) => s.load_bus_w !== undefined))
    report.demand_bus_wh = slices.reduce((n, s) => n + s.load_bus_w! * (s.end_h - s.start_h), 0);
  if (slices.every((s) => s.source_bus_w !== undefined))
    report.generation_bus_wh = slices.reduce(
      (n, s) => n + s.source_bus_w! * (s.end_h - s.start_h),
      0,
    );
  for (const g of p.goals) {
    const included = slices.filter((s) => s.start_h >= g.start_h && s.end_h <= g.end_h),
      steps = math.steps.filter((s) => s.start_h >= g.start_h && s.end_h <= g.end_h);
    const known =
        math.complete &&
        included.every((s) => s.load_bus_w !== undefined && s.source_bus_w !== undefined),
      hours = g.end_h - g.start_h;
    const required =
      included.every((s) => s.load_bus_w !== undefined) &&
      p.battery?.discharge_efficiency !== undefined
        ? included.reduce(
            (n, s) =>
              n + (s.load_bus_w! * (s.end_h - s.start_h)) / p.battery!.discharge_efficiency!,
            0,
          )
        : undefined;
    const initialAtGoal =
      g.start_h === 0
        ? (report.initial_wh ??
          (nominal !== undefined &&
          p.battery?.usable_fraction !== undefined &&
          p.battery.initial_soc !== undefined
            ? nominal * p.battery.usable_fraction * p.battery.initial_soc
            : undefined))
        : math.steps.find((s) => s.end_h === g.start_h)?.ending_wh;
    const reserve =
      report.reserve_wh ??
      (nominal !== undefined &&
      p.battery?.usable_fraction !== undefined &&
      p.battery.minimum_soc !== undefined
        ? nominal * p.battery.usable_fraction * p.battery.minimum_soc
        : undefined);
    const available =
      initialAtGoal === undefined || reserve === undefined ? undefined : initialAtGoal - reserve;
    const deficit =
      required === undefined || available === undefined
        ? undefined
        : Math.max(0, required - available);
    const demand = known
        ? included.reduce((n, s) => n + s.load_bus_w! * (s.end_h - s.start_h), 0)
        : undefined,
      generation = known
        ? included.reduce((n, s) => n + s.source_bus_w! * (s.end_h - s.start_h), 0)
        : undefined;
    const finalSoc =
      steps.at(-1)?.ending_wh !== undefined &&
      nominal !== undefined &&
      p.battery?.usable_fraction !== undefined
        ? steps.at(-1)!.ending_wh / (nominal * p.battery.usable_fraction)
        : undefined;
    let attained: 'MET' | 'NOT_MET' | 'UNDETERMINED' = 'UNDETERMINED';
    if (known) {
      if (g.kind === 'no_charge_autonomy' && deficit !== undefined)
        attained = deficit > Number.EPSILON * Math.max(1, required!) ? 'NOT_MET' : 'MET';
      if (g.kind === 'service')
        attained = steps.some((s) => s.unserved_wh > Number.EPSILON * Math.max(1, s.demand_wh))
          ? 'NOT_MET'
          : 'MET';
      if (g.kind === 'energy_neutral' && demand !== undefined && generation !== undefined)
        attained =
          generation < demand ||
          initialAtGoal === undefined ||
          steps.at(-1)!.ending_wh < initialAtGoal
            ? 'NOT_MET'
            : 'MET';
      if (g.kind === 'recharge' && g.target_soc !== undefined && finalSoc !== undefined)
        attained = finalSoc >= g.target_soc ? 'MET' : 'NOT_MET';
    }
    let scopeStatus = statusOf([
      ...(!math.complete ? included.map((s) => s.mandatory) : []),
      ...dispatched
        .filter((s) => s.start_h >= g.start_h && s.end_h <= g.end_h)
        .map((s) => s.mandatory),
    ]);
    const noChargeMath =
      g.kind === 'no_charge_autonomy' &&
      initialAtGoal !== undefined &&
      nominal !== undefined &&
      p.battery?.usable_fraction !== undefined
        ? simulateEnergyTrajectory(
            included.map((s) => ({ ...s, source_bus_w: 0, mandatory: 'satisfied' })),
            { ...store, initial_soc: initialAtGoal / (nominal * p.battery.usable_fraction) },
          )
        : undefined;
    if (g.kind === 'no_charge_autonomy' && noChargeMath?.complete && deficit !== undefined)
      attained = deficit > Number.EPSILON * Math.max(1, required!) ? 'NOT_MET' : 'MET';
    let noChargeChecks: ReturnType<typeof evaluateFunctionalEngineering> | undefined;
    const batteryTemplate = functional?.uses.find((u) => u.instance_id === bank?.instance_id);
    if (
      g.kind === 'no_charge_autonomy' &&
      batteryTemplate?.output_voltage_v !== undefined &&
      included.every((s) => s.load_bus_w !== undefined)
    ) {
      const u = structuredClone(batteryTemplate);
      u.id = 'operational.no-charge.' + g.id;
      u.mode = 'discharge';
      u.direction = 'forward';
      u.current_a = Math.max(...included.map((s) => s.load_bus_w!)) / u.output_voltage_v!;
      noChargeChecks = evaluateFunctionalEngineering(
        {
          version: 'functional-engineering.v2',
          operating_point: 'electrical-operating-point.v1',
          uses: [u],
        },
        allInstances,
        catalog,
        authority,
      );
      scopeStatus = statusOf([
        scopeStatus,
        ...noChargeChecks.checks.map((c) =>
          scopedFunctionalCheckStatus(c, noChargeChecks!.version, authority),
        ),
      ]);
    }

    const solar = sourceMetrics.filter(
      (s) => s.kind === 'solar' && s.start_h >= g.start_h && s.end_h <= g.end_h,
    );
    const exposure =
      solar.length &&
      solar.every((s) => s.linear_bus_wh_per_stc_w !== undefined || s.available_input_w === 0)
        ? solar.reduce((n, s) => n + (s.linear_bus_wh_per_stc_w ?? 0), 0)
        : undefined;
    const pvBound =
      demand !== undefined &&
      exposure !== undefined &&
      exposure > 0 &&
      p.sources.filter((s) => s.kind === 'solar').length === 1 &&
      !sourceMetrics.some((s) => s.kind !== 'solar' && (s.allocated_bus_w ?? 0) > 0)
        ? demand / exposure
        : undefined;
    report.goals.push({
      id: g.id,
      priority: g.priority,
      kind: g.kind,
      ...(noChargeChecks ? { no_charge_battery_checks: noChargeChecks } : {}),
      model_attainment: attained,
      attainment:
        attained === 'NOT_MET' || scopeStatus === 'blocked'
          ? 'NOT_MET'
          : attained === 'UNDETERMINED' || scopeStatus !== 'satisfied'
            ? 'UNDETERMINED'
            : p.assumption_ids.length
              ? 'MET_WITH_CONDITIONS'
              : 'MET',
      ...(g.kind !== 'no_charge_autonomy' || required === undefined
        ? {}
        : { required_usable_wh: required }),
      ...(available === undefined ? {} : { available_usable_wh: available }),
      ...(g.kind === 'no_charge_autonomy' && deficit !== undefined
        ? { shortfall_wh: deficit }
        : g.kind === 'service' && known
          ? { shortfall_wh: steps.reduce((n, s) => n + s.unserved_wh, 0) }
          : g.kind === 'energy_neutral' && demand !== undefined && generation !== undefined
            ? { shortfall_wh: Math.max(0, demand - generation) }
            : g.kind === 'recharge' &&
                g.target_soc !== undefined &&
                finalSoc !== undefined &&
                nominal !== undefined &&
                p.battery?.usable_fraction !== undefined
              ? {
                  shortfall_wh: Math.max(
                    0,
                    (g.target_soc - finalSoc) * nominal * p.battery.usable_fraction,
                  ),
                }
              : {}),
      ...(noChargeMath?.complete
        ? {
            attainable_no_charge_hours:
              noChargeMath.first_reserve_h === undefined
                ? hours
                : noChargeMath.first_reserve_h - g.start_h,
          }
        : {}),
      ...(g.target_soc === undefined ? {} : { target_soc: g.target_soc }),
      ...(finalSoc === undefined ? {} : { ending_soc: finalSoc }),
      ...(demand !== undefined && generation !== undefined
        ? { supplemental_bus_wh: Math.max(0, demand - generation) }
        : {}),
      ...(g.kind === 'energy_neutral' && pvBound !== undefined
        ? { conditional_minimum_stc_w: pvBound }
        : {}),
      explanation:
        g.kind === 'no_charge_autonomy'
          ? 'Exact event-resolved no-charge trajectory excludes all charging inside the requested interval. Charging outside it cannot erase the requirement. Battery current/BMS checks are separately recomputed at the no-charge load; a reserve time reaching the horizon is a lower bound.'
          : 'Goal attainment is separate from electrical permission; model results remain conditional on source, installation and schedule evidence',
    });
    if (g.kind === 'energy_neutral' && pvBound !== undefined)
      report.remedies.push({
        kind: 'additional_pv',
        value: pvBound,
        unit: 'W STC aggregate lower bound',
        status: 'computed_requirement_not_a_verified_hardware_remedy',
        condition:
          'Unclipped energy lower bound under this exact named resource/derate/efficiency profile; timing, storage losses, controller clipping, programmed settings and all source/installation predicates must be reevaluated. Not an installed minimum or weather forecast.',
      });
    const chargingRates = included
      .filter(
        (s) =>
          s.source_bus_w !== undefined &&
          s.load_bus_w !== undefined &&
          s.source_bus_w > s.load_bus_w,
      )
      .flatMap((s) =>
        p.battery?.charge_efficiency === undefined
          ? []
          : [(s.source_bus_w! - s.load_bus_w!) * p.battery.charge_efficiency],
      );
    if (
      g.kind === 'recharge' &&
      g.target_soc !== undefined &&
      initialAtGoal !== undefined &&
      nominal !== undefined &&
      p.battery?.usable_fraction !== undefined &&
      chargingRates.length &&
      Math.min(...chargingRates) > 0
    )
      report.remedies.push({
        kind: 'supplemental_charging',
        value:
          Math.max(0, g.target_soc * nominal * p.battery.usable_fraction - initialAtGoal) /
          Math.min(...chargingRates),
        unit: 'h optimistic constant-rate lower bound',
        status: 'computed_requirement_not_a_verified_hardware_remedy',
        condition:
          'Optimistic duration from available net surplus and charge efficiency, before taper or curtailed windows. Actual recharge attainment uses the full accepted trajectory; source/current and battery acceptance predicates still govern. Not promised charging hours.',
      });
    if (deficit !== undefined && deficit > 0 && g.kind === 'no_charge_autonomy')
      report.remedies.push({
        kind: 'additional_usable_storage',
        value: deficit,
        unit: 'Wh',
        status: 'computed_requirement_not_a_verified_hardware_remedy',
        condition:
          'Requires a real admissible bank and full binding/current/topology evaluation; more storage cannot fix a persistent generation deficit',
      });
    if (demand !== undefined && generation !== undefined && demand > generation)
      report.remedies.push({
        kind: 'supplemental_charging',
        value: demand - generation,
        unit: 'Wh bus',
        status: 'computed_requirement_not_a_verified_hardware_remedy',
        condition:
          'Must be available in the permitted window through a real qualified charging path; does not satisfy strict no-charge autonomy',
      });
  }
  for (const bound of capabilityBounds)
    if (
      bound.unit === 'W' &&
      bound.actual !== undefined &&
      bound.qualified_limit !== undefined &&
      bound.actual > bound.qualified_limit
    )
      report.remedies.push({
        kind: 'replace_bottleneck',
        value: bound.actual,
        unit: 'W at ' + bound.instance_id,
        status: 'computed_requirement_not_a_verified_hardware_remedy',
        condition:
          'Current bound ' +
          bound.qualified_limit +
          'W is insufficient in this exact mode/window. Bind and evaluate a genuinely supported replacement/feed or a lower/coordinated load plan; never bypass protection or assume an AC appliance is DC compatible.',
      });
  const first = proofs[0]!;
  const goalFailure = report.goals.some(
      (g) => g.priority === 'mandatory' && g.attainment === 'NOT_MET',
    ),
    goalUnknown = report.goals.some(
      (g) => g.priority === 'mandatory' && g.attainment === 'UNDETERMINED',
    );
  const status = statusOf([
    report.mandatory,
    ...(goalFailure ? ['blocked' as const] : []),
    ...(!math.complete || goalUnknown ? ['unresolved' as const] : []),
  ]);
  const original = {
    ...structuredClone(input),
    ...(authority ? { evaluation_provenance: authority.provenance } : {}),
  };
  const body = {
    ...first,
    input: original,
    input_digest: passportDigest(original),
    operational_adequacy: report,
    // First-point details remain reproducible; the report contains every later
    // predicate. This aggregate decision prevents a later unsafe mode or failed
    // mandatory plan from being hidden behind the first point's summary.
    decisions: [
      ...first.decisions,
      {
        id: 'operational-plan:' + p.id,
        status,
        code: 'operational_plan_outcome',
        rule_id: 'operational-plan',
        rule_revision: 'operational-plan.v1',
        evidence_refs: [],
        assumption_ids: p.assumption_ids,
        message:
          'Aggregate time-window electrical outcome and mandatory operational goals; preferred shortages retain the candidate.',
        inputs: {
          plan_id: p.id,
          electrical: report.mandatory,
          mathematical_completeness: report.mathematical_completeness,
          mandatory_goal_failure: goalFailure,
          mandatory_goal_unknown: goalUnknown,
        },
      },
    ],
    result: {
      ...first.result,
      status,
      assertion_scope: 'time-resolved-operational-plan' as const,
      limitations: [
        ...first.result.limitations,
        'Time-model predictions depend on explicit resource, usable-SOC, charge-acceptance and loaded-loss assumptions; this is not weather prediction or installation certification.',
        'Service beyond reserve requires intervention or load shedding. An ideal modeled reserve cutoff does not establish an installed automatic controller. Available charging and curtailed/tapered dispatch are separately checked; unknown predicates withhold permission.',
      ],
    },
  };
  const { passport_digest: _digest, ...unsigned } = body;
  return { ...unsigned, passport_digest: passportDigest(unsigned) };
}
