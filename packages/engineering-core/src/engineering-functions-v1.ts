// Historical functional-engineering.v1 replay only. Never used for new v2 preparations.
import type {
  ComponentLibraryRecord,
  ComponentLogicalPort,
  CapabilityType,
} from './component-library.js';
import type { EngineeringProfile as CurrentEngineeringProfile } from './engineering-profile.js';
type EngineeringProfile = Omit<CurrentEngineeringProfile, 'functional_model'> & {
  functional_model?: FunctionalEngineeringModel;
};
type LegacyRecord = Pick<
  ComponentLibraryRecord,
  'id' | 'model' | 'manufacturer' | 'verification_status' | 'ports' | 'battery' | 'electrical'
> & { engineering_profile?: EngineeringProfile; [key: string]: unknown };
import {
  parseSourceGroundedDraft,
  type SourceGroundedDraft,
  type SourceGroundedFact,
} from './source-grounded-draft.js';
import {
  proposedEngineeringPropertyBindings,
  qualifyEngineeringProperty,
  sourcePropertyContract,
} from './qualified-engineering-properties.js';
import Ajv2020 from 'ajv/dist/2020.js';
import functionalSchema from '../../../data/schemas/functional-engineering-v1.schema.json' with { type: 'json' };
import functionalRuleData from './functional-engineering-rule-v1.js';
import { evaluateEngineeringEnvelope, type OperatingScenario } from './engineering-envelope.js';

const Ajv = Ajv2020 as unknown as new (options: object) => {
  compile(schema: unknown): ((v: unknown) => boolean) & { errors?: unknown };
};
const validContext = new Ajv({ strict: false, strictNumbers: true }).compile(functionalSchema);
// This module owns immutable project rule metadata. Per-result copies prevent a
// consumer from mutating policy for a later evaluation; no other module is called
// during freezing, preserving late initialization across the profile/envelope cycle.
const freezeFunctionalRule = (value: unknown): void => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeFunctionalRule);
    Object.freeze(value);
  }
};
freezeFunctionalRule(functionalRuleData);

export const FUNCTIONAL_ENGINEERING_VERSION = 'functional-engineering.v1';
export type EngineeringFunctionKind =
  | 'pv_source'
  | 'charge_controller'
  | 'dc_converter'
  | 'battery'
  | 'inverter_charger'
  | 'monitor'
  | 'disconnect'
  | 'distribution';
export interface EngineeringFunction {
  id: string;
  kind: EngineeringFunctionKind;
  source_fact_ids: string[];
  peak_duty?: {
    version: 'peak-duty.v1';
    peak_duration_s: number;
    peak_fraction_of_continuous: number;
    recovery_alternatives: { minimum_duration_s: number; maximum_load_fraction: number }[];
    source_fact_ids: string[];
  };
  interfaces: {
    role:
      | 'input'
      | 'output'
      | 'battery'
      | 'ac_input'
      | 'ac_output'
      | 'sense'
      | 'supply'
      | 'contact_a'
      | 'contact_b'
      | 'branches';
    port_id: string;
    domain: 'dc' | 'ac';
    direction: 'input' | 'output' | 'bidirectional';
    source_fact_ids: string[];
    source_mode?: string;
    physical_terminal_group_id?: string;
    /** An electrical interface is not a pinout, connector mate or protection proof. */
    physical_terminal_status: 'source_grouped' | 'unknown';
  }[];
}
export interface FunctionalEngineeringModel {
  version: typeof FUNCTIONAL_ENGINEERING_VERSION;
  functions: EngineeringFunction[];
}
export interface FunctionalEngineeringUse {
  id: string;
  instance_id: string;
  function_id: string;
  mode?: string;
  charge_profile_mode?: string;
  input_voltage_v?: number;
  output_voltage_v?: number;
  battery_nominal_voltage_v?: number;
  output_power_w?: number;
  apparent_power_va?: number;
  power_factor?: number;
  current_a?: number;
  duration_s?: number;
  rating_basis?: 'continuous' | 'peak';
  duty_history?: { duration_s: number; fraction_of_continuous: number };
  direction?: 'forward' | 'reverse';
  operating_state?: 'starting' | 'running' | 'off';
  requires_isolation?: boolean;
  primary_secondary_tied?: boolean;
  optimizer_present?: boolean;
  temperature_c?: number;
  altitude_m?: number;
  relative_humidity_percent?: number;
  mounting_support_mass_kg?: number;
  orientation?: string;
  temperature_point?: 'ambient' | 'battery_cell' | 'battery_internal' | 'case' | 'module';
  series_count?: number;
  parallel_count?: number;
  matched_bank?: boolean;
  heater_active?: boolean;
  switch_closed?: boolean;
  automatic_switch?: {
    control_voltage_v: number;
    sensed_voltage_v: number;
    steady_duration_s: number;
    control_mode: 'automatic' | 'manual_open' | 'manual_closed';
  };
  switching_under_load?: boolean;
  prospective_fault_a?: number;
  installed_shunt?: {
    current_a: number;
    drop_mv: number;
    configured: boolean;
    zero_calibrated: boolean;
  };
  measured_current_a?: number;
  measured_drop_mv?: number;
  required_accuracy_percent?: number;
  accuracy_basis?: 'reading' | 'full_scale';
  protocol?: string;
  peer_protocol?: string;
  peer_electrical_interface?: string;
  electrical_interface?: string;
  charger_settings?: {
    chemistry: string;
    max_voltage_v: number;
    max_current_a: number;
    equalization: boolean;
    temperature_compensation: boolean;
  };
  /** Qualified project assumption, never re-labelled manufacturer efficiency. */
  efficiency_assumption?: { fraction: number; rationale: string };
  source_present?: boolean;
  source_limit_a?: number;
  bypass_load_a?: number;
  charger_input_a?: number;
  ac_relationship?: 'single_phase' | 'split_phase' | 'same_phase_legs';
  ac_loads?: NonNullable<OperatingScenario['ac_loads']>;
  source_relationship?: OperatingScenario['source_relationship'];
  source_line_neutral_v?: number;
  source_line_line_v?: number;
  profile_ac_mode?: string;
  envelope_demands?: OperatingScenario['demands'];
  required_capacity_group_ids?: string[];
  leg?: 'L1' | 'L2';
  neutral_current_a?: number;
  neutral_bond_configured?: boolean;
  neutral_bond_state?: 'open' | 'closed';
  source_neutral_bonded?: boolean;
  bms_state?: {
    charge_enabled: boolean;
    discharge_enabled: boolean;
    heater_ready?: boolean;
    recovery_requested?: boolean;
    previous_trip?: 'low_voltage' | 'high_voltage' | 'temperature' | 'short_circuit';
    recovery_voltage_v?: number;
  };
  clearances_mm?: { above?: number; below?: number; left?: number; right?: number };
  conditions: SourceGroundedFact['conditions'];
}
export interface FunctionalPvArray {
  id: string;
  controller_use_id: string;
  /** Ordered physical members of each explicit series string. No model count expansion. */
  strings: { id: string; module_instance_ids: string[]; tracker_id: string; terminal_id: string }[];
  cell_temperature_c?: number;
  cell_temperature_rationale?: string;
  irradiance_w_m2?: number;
  spectrum?: string;
  current_upper_factors?: { isc: number; imp: number; rationale: string };
  operating_input_voltage_v?: number;
  operating_mode?: 'start' | 'run';
}
export interface FunctionalEngineeringContext {
  version: typeof FUNCTIONAL_ENGINEERING_VERSION;
  uses: FunctionalEngineeringUse[];
  arrays?: FunctionalPvArray[];
  connections?: {
    id: string;
    from_use_id: string;
    to_use_id: string;
    kind: 'charging' | 'power' | 'measurement';
    from_port_id: string;
    to_port_id: string;
  }[];
}
export interface FunctionalEngineeringCheck {
  id: string;
  subject: string;
  truth: 'YES' | 'NO' | 'UNKNOWN';
  cause:
    | 'SUPPORTED_CONDITIONAL_DIAGNOSTIC'
    | 'SOURCE_NOT_ESTABLISHED'
    | 'QUALIFICATION_OR_NORMALIZATION_FAILURE'
    | 'MODEL_SCOPE_OR_REVISION_UNRESOLVED'
    | 'FUNCTION_OR_PORT_CONTRACT_GAP'
    | 'MISSING_INSTALLED_INPUT'
    | 'KNOWN_PHYSICAL_INCOMPATIBILITY'
    | 'AUTHORITY_NOT_ADMITTED';
  reason: string;
  fact_ids: string[];
  inputs?: unknown;
}
export interface FunctionalEngineeringCalculation {
  id: string;
  formula: string;
  inputs: Record<string, number>;
  value: number;
  unit: string;
  fact_ids: string[];
  assumptions: string[];
  relation?: 'equals' | 'less_than';
}
export interface FunctionalEngineeringResult {
  /** Public structural metadata avoids leaking JSON module imports into emitted
   * declarations consumed under NodeNext. Values remain owned by rule data. */
  rule_data: {
    id: string;
    version: string;
    status: string;
    kind: string;
    description: string;
    inputs: unknown[];
    expression: unknown;
    assumptions: string[];
    source_refs: { type: string; title: string; path: string }[];
    tests: unknown[];
  };
  version: typeof FUNCTIONAL_ENGINEERING_VERSION;
  diagnostic_status: 'SATISFIED' | 'BLOCKED' | 'UNRESOLVED';
  authority: 'PROVISIONAL_DIAGNOSTIC_ONLY';
  checks: FunctionalEngineeringCheck[];
  calculations: FunctionalEngineeringCalculation[];
}

// Closed generic role interpretations come from the existing source-owned
// supported_function assertion, never brand/model/category name. Numeric meaning
// still belongs to engineering-property-definitions and its qualifier contracts.
const kinds: Record<string, EngineeringFunctionKind> = {
  solar: 'pv_source',
  mppt: 'charge_controller',
  converter: 'dc_converter',
  battery: 'battery',
  multifunction: 'inverter_charger',
  dccharger: 'charge_controller',
  monitor: 'monitor',
  switch: 'disconnect',
  distribution: 'distribution',
};
const capability: Record<EngineeringFunctionKind, CapabilityType> = {
  pv_source: 'solar_energy_conversion',
  charge_controller: 'charging',
  dc_converter: 'dc_to_dc_conversion',
  battery: 'energy_storage',
  inverter_charger: 'inversion',
  monitor: 'monitoring',
  disconnect: 'distribution',
  distribution: 'distribution',
};
const peakTechnicalGuard = (text: string) =>
  [
    'Peak duty/recovery and thermal applicability must be proven',
    'Peak duty/loading curve applies',
    'Peak loading duty pattern and complete derating applicability unresolved',
    'Note5 maximum3s plus loading-pattern prerequisites',
  ].includes(text) || /^Duty model unsupported; no\d+(?:\.\d+)?W continuous rating$/.test(text);
const equivalentJson = (a: unknown, b: unknown) => {
  const encode = (v: unknown) =>
    JSON.stringify(v, (_key, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((k) => [k, value[k]]),
          )
        : value,
    );
  return encode(a) === encode(b);
};
function sourcePeakDuty(draft: SourceGroundedDraft): EngineeringFunction['peak_duty'] {
  const candidates = draft.facts.filter(
    (f) =>
      f.quantity === 'peak_loading_pattern' &&
      f.normalized.unit === 'text' &&
      typeof f.normalized.value === 'string' &&
      f.unresolved_conditions.every(peakTechnicalGuard) &&
      (f.disposition !== 'evidence_ambiguity' || f.unresolved_conditions.length > 0),
  );
  if (candidates.length !== 1) return undefined;
  // Closed authored-summary grammar, not a PDF parser or brand/SKU switch.
  // Percent-to-fraction is the exact /100 unit conversion. Original source text
  // and technical holds survive; a new conditional model resolves software gaps.
  const match =
    /^(\d+(?:\.\d+)?)s at(\d+(?:\.\d+)?)%(?:; preceding|, preceded by)(\d+(?:\.\d+)?)s at(\d+(?:\.\d+)?)% or(\d+(?:\.\d+)?)s at(\d+(?:\.\d+)?)%$/.exec(
      String(candidates[0]!.normalized.value),
    );
  if (!match) return undefined;
  return {
    version: 'peak-duty.v1',
    peak_duration_s: Number(match[1]),
    peak_fraction_of_continuous: Number(match[2]) / 100,
    recovery_alternatives: [
      { minimum_duration_s: Number(match[3]), maximum_load_fraction: Number(match[4]) / 100 },
      { minimum_duration_s: Number(match[5]), maximum_load_fraction: Number(match[6]) / 100 },
    ],
    source_fact_ids: [candidates[0]!.id],
  };
}
const interfaceRoles: Record<
  EngineeringFunctionKind,
  [
    EngineeringFunction['interfaces'][number]['role'],
    'dc' | 'ac',
    ComponentLogicalPort['direction'],
  ][]
> = {
  pv_source: [['output', 'dc', 'output']],
  charge_controller: [
    ['input', 'dc', 'input'],
    ['battery', 'dc', 'output'],
  ],
  dc_converter: [
    ['input', 'dc', 'input'],
    ['output', 'dc', 'output'],
  ],
  battery: [['battery', 'dc', 'bidirectional']],
  inverter_charger: [
    ['battery', 'dc', 'bidirectional'],
    ['ac_input', 'ac', 'input'],
    ['ac_output', 'ac', 'output'],
  ],
  monitor: [
    ['supply', 'dc', 'input'],
    ['sense', 'dc', 'input'],
  ],
  disconnect: [
    ['contact_a', 'dc', 'bidirectional'],
    ['contact_b', 'dc', 'bidirectional'],
  ],
  distribution: [
    ['input', 'dc', 'input'],
    ['branches', 'dc', 'output'],
  ],
};
/** Pure new proposal revision. Original source/draft is never mutated, and this
 * function refuses to silently alter an already admitted record. Electrical role
 * interfaces deliberately do not assert physical terminal identity or pinout. */
export function prepareFunctionalProduct(record: LegacyRecord): LegacyRecord {
  if (record.verification_status !== 'unverified')
    throw Error('Only unreviewed proposals may be prepared');
  const profile = record.engineering_profile;
  if (!profile?.source_specification) throw Error('Source-owned draft required');
  const draft = parseSourceGroundedDraft(profile.source_specification);
  const support = draft.facts.filter((f) => f.quantity === 'supported_function');
  const functions: EngineeringFunction[] = support.flatMap((f) => {
    const kind = kinds[String(f.normalized.value)];
    if (!kind) return [];
    const interfaces: EngineeringFunction['interfaces'] = interfaceRoles[kind].map(
      ([role, domain, direction]) => {
        const physical = draft.ports?.filter(
          (p) => p.domain === domain && p.direction === direction,
        );
        const known = physical?.length === 1 ? physical[0] : undefined;
        return {
          role,
          port_id: known
            ? 'source.' + known.id.toLowerCase().replace(/[^a-z0-9._-]/g, '_')
            : 'function.' + role,
          domain,
          direction,
          source_fact_ids: known?.source_fact_ids ?? [f.id],
          ...(known ? { physical_terminal_group_id: known.id } : {}),
          physical_terminal_status: known ? 'source_grouped' : 'unknown',
        };
      },
    );
    if (kind === 'charge_controller') {
      const inputFacts = draft.facts.filter(
        (f) =>
          f.quantity === 'input_voltage_range' &&
          f.direction === 'input' &&
          f.electrical_domain === 'dc',
      );
      const modes = [...new Set(inputFacts.map((f) => f.mode))];
      if (modes.length > 1) {
        interfaces.splice(
          interfaces.findIndex((i) => i.role === 'input'),
          1,
        );
        for (const mode of modes)
          interfaces.push({
            role: 'input',
            port_id: 'function.input.' + mode.replace(/[^a-z0-9._-]/gi, '_'),
            domain: 'dc',
            direction: 'input',
            source_mode: mode,
            source_fact_ids: inputFacts.filter((f) => f.mode === mode).map((f) => f.id),
            physical_terminal_status: 'unknown',
          });
      }
    }
    const peak = sourcePeakDuty(draft);
    return [
      {
        id: 'function.' + kind,
        kind,
        source_fact_ids: [f.id],
        interfaces,
        ...(peak ? { peak_duty: peak } : {}),
      },
    ];
  });
  const unconditioned = (
    quantities: string[],
    domain: 'dc' | 'ac',
    direction?: string,
    mode?: string,
  ) => {
    const fs = draft.facts.filter(
      (f) =>
        quantities.includes(f.quantity) &&
        f.electrical_domain === domain &&
        (!direction || f.direction === direction) &&
        (!mode || f.mode === mode) &&
        !f.conditions.length &&
        qualifyEngineeringProperty(f).typed,
    );
    return fs.length && new Set(fs.map((f) => JSON.stringify(f.normalized))).size === 1
      ? fs[0]!.normalized.value
      : undefined;
  };
  const ports: ComponentLogicalPort[] = functions.flatMap((f) =>
    f.interfaces.map((i) => {
      const input = ['input', 'supply', 'ac_input'].includes(i.role);
      const voltage =
        f.kind === 'battery'
          ? (unconditioned(['system_voltage_class'], 'dc') ??
            unconditioned(['nominal_voltage'], 'dc'))
          : unconditioned(
              input ? ['input_voltage_range'] : ['output_voltage_range'],
              i.domain,
              input ? 'input' : 'output',
              i.source_mode,
            );
      return {
        id: i.port_id,
        domain: i.domain,
        direction: i.direction,
        ...(typeof voltage === 'number' ||
        (voltage && typeof voltage === 'object' && 'min' in voltage)
          ? { voltage_v: voltage }
          : {}),
        notes:
          'Provisional logical function interface; physical pin/terminal identity remains unknown.',
      };
    }),
  );
  const caps = functions.map((f) => ({
    id: f.id,
    type: capability[f.kind],
    port_ids: f.interfaces.map((i) => i.port_id),
  }));
  const paths = functions.flatMap((f) => {
    const port = (role: string) => f.interfaces.find((i) => i.role === role)!.port_id;
    if (f.kind === 'dc_converter')
      return [
        {
          id: f.id + '.forward',
          capability_id: f.id,
          from_port: port('input'),
          to_port: port('output'),
        },
      ];
    if (f.kind === 'charge_controller') {
      const solar = draft.facts.some((s) => s.quantity === 'max_input_voc');
      if (solar)
        caps.push({
          id: f.id + '.solar',
          type: 'solar_energy_conversion',
          port_ids: [port('input'), port('battery')],
        });
      else
        caps.push({
          id: f.id + '.conversion',
          type: 'dc_to_dc_conversion',
          port_ids: [port('input'), port('battery')],
        });
      return f.interfaces
        .filter((i) => i.role === 'input')
        .map((i) => {
          const sourceSolar = solar || i.source_mode === 'solar_charging';
          if (sourceSolar && !solar)
            caps.push({
              id: f.id + '.solar.' + i.port_id,
              type: 'solar_energy_conversion',
              port_ids: [i.port_id, port('battery')],
            });
          return {
            id: f.id + '.charge.' + i.port_id,
            capability_id: solar
              ? f.id + '.solar'
              : sourceSolar
                ? f.id + '.solar.' + i.port_id
                : f.id,
            from_port: i.port_id,
            to_port: port('battery'),
          };
        });
    }
    if (f.kind === 'inverter_charger') {
      caps.push({
        id: f.id + '.charging',
        type: 'charging',
        port_ids: [port('ac_input'), port('battery')],
      });
      return [
        {
          id: f.id + '.invert',
          capability_id: f.id,
          from_port: port('battery'),
          to_port: port('ac_output'),
        },
        {
          id: f.id + '.charge',
          capability_id: f.id + '.charging',
          from_port: port('ac_input'),
          to_port: port('battery'),
        },
      ];
    }
    return [];
  });
  const nominal = unconditioned(['nominal_voltage'], 'dc');
  const capacity = draft.facts.find(
    (f) => f.quantity === 'capacity' && !f.conditions.length && qualifyEngineeringProperty(f).typed,
  )?.normalized.value;
  const energy = draft.facts.find(
    (f) => f.quantity === 'energy' && !f.conditions.length && qualifyEngineeringProperty(f).typed,
  )?.normalized.value;
  return {
    ...structuredClone(record),
    ...(functions.some((f) => f.kind === 'battery')
      ? {
          electrical: {
            ...record.electrical,
            ...(numeric(nominal) ? { nominal_voltage_v: nominal } : {}),
          },
          battery: {
            ...record.battery,
            ...(numeric(capacity) ? { nominal_capacity_ah: capacity } : {}),
            ...(numeric(energy) ? { nominal_energy_wh: energy } : {}),
          },
        }
      : {}),
    ports,
    capabilities: caps,
    power_paths: paths,
    engineering_profile: {
      ...structuredClone(profile),
      property_bindings: proposedEngineeringPropertyBindings(draft),
      functional_model: { version: FUNCTIONAL_ENGINEERING_VERSION, functions },
    },
  };
}

export function functionalModelErrors(profile: EngineeringProfile): string[] {
  const model = profile.functional_model;
  if (!model) return [];
  const draft = profile.source_specification;
  if (!draft) return ['Functional model requires source specification'];
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const fn of model.functions) {
    if (fn.peak_duty && !equivalentJson(fn.peak_duty, sourcePeakDuty(draft)))
      errors.push('Peak duty lacks exact source-owned quantitative reconstruction');
    if (ids.has(fn.id)) errors.push('Duplicate function identity');
    ids.add(fn.id);
    if (
      !fn.source_fact_ids.length ||
      fn.source_fact_ids.some(
        (id) =>
          !draft.facts.some(
            (f) =>
              f.id === id &&
              f.quantity === 'supported_function' &&
              kinds[String(f.normalized.value)] === fn.kind,
          ),
      )
    )
      errors.push('Function meaning lacks exact source evidence');
    const roles = interfaceRoles[fn.kind];
    if (
      !roles ||
      roles.some(([role, domain, direction]) => {
        const count = fn.interfaces.filter(
          (i) => i.role === role && i.domain === domain && i.direction === direction,
        ).length;
        return fn.kind === 'charge_controller' && role === 'input' ? count < 1 : count !== 1;
      }) ||
      fn.interfaces.some(
        (i) => !roles.some(([r, d, v]) => i.role === r && i.domain === d && i.direction === v),
      )
    )
      errors.push('Function interface relationship mismatch');
    if (new Set(fn.interfaces.map((i) => i.port_id)).size !== fn.interfaces.length)
      errors.push('Reused function interface identity');
    for (const i of fn.interfaces)
      if (
        !i.source_fact_ids.length ||
        i.source_fact_ids.some((id) => !draft.facts.some((f) => f.id === id))
      )
        errors.push('Interface lacks owned source evidence');
    for (const i of fn.interfaces)
      if (
        i.source_mode &&
        !i.source_fact_ids.some((id) =>
          draft.facts.some(
            (f) => f.id === id && f.mode === i.source_mode && f.direction === i.direction,
          ),
        )
      )
        errors.push('Interface mode lacks exact source ownership');
    for (const i of fn.interfaces)
      if (
        i.physical_terminal_status === 'source_grouped' &&
        !draft.ports?.some(
          (p) =>
            p.id === i.physical_terminal_group_id &&
            p.domain === i.domain &&
            p.direction === i.direction &&
            i.source_fact_ids.every((id) => p.source_fact_ids.includes(id)),
        )
      )
        errors.push('Physical terminal grouping lacks exact source ownership');
  }
  return errors;
}

const numeric = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const within = (a: unknown, b: unknown): boolean | undefined =>
  typeof a === 'number' && typeof b === 'number'
    ? a === b
    : typeof a === 'number' && b && typeof b === 'object' && 'min' in b && 'max' in b
      ? a >= Number(b.min) && a <= Number(b.max)
      : undefined;
const normalizedMode = (mode: string) =>
  (
    ({
      inverting: 'inversion',
      charging: 'charge',
      discharging: 'discharge',
      dc_conversion: 'conversion',
    }) as Record<string, string>
  )[mode] ?? mode;
function functionalFactApplies(
  f: SourceGroundedFact,
  use: FunctionalEngineeringUse,
  mode = true,
  qualifiedPeakReference = false,
) {
  return (
    qualifyEngineeringProperty(f, 'functional-v1').typed &&
    f.conditions.every((c) => {
      // A rated-load test point for a continuous capacity is a source reference,
      // not a requirement that the user's load equal the device's full rating.
      // Other properties (notably efficiency) retain exact load applicability.
      if (
        (f.basis === 'continuous' || qualifiedPeakReference) &&
        sourcePropertyContract(
          f.quantity,
          f.normalized.unit,
        )?.functional_reference_conditions?.some(
          (r) => r.key === c.key && r.unit === c.unit && r.value === c.value,
        )
      )
        return true;
      if (c.key === 'ambient_max_c' && c.unit === 'degC' && numeric(c.value))
        return (
          use.temperature_point === 'ambient' &&
          use.temperature_c !== undefined &&
          use.temperature_c <= c.value
        );
      const typed: Record<string, { unit: string; value: unknown }> = {
        input_voltage_v: { unit: 'V', value: use.input_voltage_v },
        output_voltage_v: { unit: 'V', value: use.output_voltage_v },
        battery_voltage_v: { unit: 'V', value: use.battery_nominal_voltage_v },
        ambient_temperature_c: {
          unit: 'degC',
          value: use.temperature_point === 'ambient' ? use.temperature_c : undefined,
        },
        measurement_point: { unit: 'text', value: use.temperature_point },
        altitude_m: { unit: 'm', value: use.altitude_m },
        duration_s: { unit: 's', value: use.duration_s },
        duration: { unit: 's', value: use.duration_s },
        power_factor: { unit: 'fraction', value: use.power_factor },
        orientation: { unit: 'text', value: use.orientation },
        phase: { unit: 'text', value: use.source_relationship },
        trip_kind: { unit: 'text', value: use.bms_state?.previous_trip },
      };
      const known = typed[c.key];
      const supplied =
        known?.unit === c.unit && known.value !== undefined
          ? {
              key: c.key,
              unit: c.unit,
              value: known.value as SourceGroundedFact['conditions'][number]['value'],
            }
          : use.conditions.find((v) => v.key === c.key && v.unit === c.unit);
      return (
        supplied !== undefined &&
        (equal(c.value, supplied.value) ||
          within(supplied.value, c.value) === true ||
          (['duration', 'duration_s'].includes(c.key) &&
            c.unit === 's' &&
            numeric(c.value) &&
            numeric(supplied.value) &&
            supplied.value >= 0 &&
            supplied.value <= c.value))
      );
    }) &&
    (!mode ||
      use.mode === undefined ||
      normalizedMode(f.mode) === normalizedMode(use.mode) ||
      f.mode === use.charge_profile_mode ||
      ['all', 'mounting', 'battery'].includes(f.mode) ||
      (f.mode === 'charging' && use.mode.endsWith('_charging')) ||
      (f.mode.startsWith('charging_') &&
        normalizedMode(use.mode) === 'charge' &&
        f.conditions.some((c) => c.key === 'phase')) ||
      (f.mode === 'ac_input' && ['charging', 'bypass'].includes(use.mode)))
  );
}
function functionalRating(
  draft: SourceGroundedDraft,
  use: FunctionalEngineeringUse,
  quantities: string[],
  mode = true,
) {
  const fs = draft.facts.filter(
    (f) => quantities.includes(f.quantity) && functionalFactApplies(f, use, mode),
  );
  return fs.length && new Set(fs.map((f) => JSON.stringify(f.normalized))).size === 1
    ? { value: fs[0]!.normalized.value, ids: fs.map((f) => f.id) }
    : undefined;
}

/** The same conditional evaluator is called by Phase 5 and Phase 3. Its YES is
 * a provisional numeric/functional diagnostic, never a selection authority gate.
 * Each source condition is conjunctive. A project context cannot erase a source
 * hold, supply a missing source property, or reclassify an ambiguous edition. */
export function evaluateFunctionalEngineering(
  context: FunctionalEngineeringContext,
  instances: readonly { id: string; component_id: string }[],
  catalog: readonly LegacyRecord[],
): FunctionalEngineeringResult {
  if (context.version !== FUNCTIONAL_ENGINEERING_VERSION)
    throw Error('Unsupported functional engineering context');
  if (!validContext(context))
    throw Error('Invalid functional context: ' + JSON.stringify(validContext.errors));
  const checks: FunctionalEngineeringCheck[] = [],
    calculations: FunctionalEngineeringCalculation[] = [];
  const unique = (values: readonly { id: string }[]) => {
    if (new Set(values.map((v) => v.id)).size !== values.length)
      throw Error('Ambiguous functional identity');
  };
  unique(context.uses);
  unique(instances);
  unique(catalog);
  unique(context.arrays ?? []);
  unique(context.connections ?? []);
  const owners = new Map(
    instances.map((i) => [i.id, catalog.find((c) => c.id === i.component_id)]),
  );
  const add = (
    id: string,
    subject: string,
    test: boolean | undefined,
    reason: string,
    fact_ids: string[] = [],
    inputs?: unknown,
    cause?: FunctionalEngineeringCheck['cause'],
  ) => {
    checks.push({
      id,
      subject,
      truth: test === undefined ? 'UNKNOWN' : test ? 'YES' : 'NO',
      cause:
        cause ??
        (test === undefined
          ? 'MISSING_INSTALLED_INPUT'
          : test
            ? 'SUPPORTED_CONDITIONAL_DIAGNOSTIC'
            : 'KNOWN_PHYSICAL_INCOMPATIBILITY'),
      reason,
      fact_ids,
      ...(inputs === undefined ? {} : { inputs }),
    });
  };
  const calculation = (
    id: string,
    formula: string,
    inputs: Record<string, number>,
    value: number,
    unit: string,
    fact_ids: string[],
    assumptions: string[] = [],
  ) => {
    if (!Number.isFinite(value)) throw Error('Nonfinite functional calculation');
    calculations.push({
      id,
      formula,
      inputs,
      value,
      unit,
      fact_ids: [...new Set(fact_ids)].sort(),
      assumptions,
    });
    return value;
  };
  const state = new Map<
    string,
    {
      use: FunctionalEngineeringUse;
      record: LegacyRecord;
      draft: SourceGroundedDraft;
      fn: EngineeringFunction;
    }
  >();
  for (const use of context.uses) {
    if (new Set(use.conditions.map((c) => c.key)).size !== use.conditions.length)
      throw Error('Competing installed functional conditions');
    const duplicated: Record<string, number | string | undefined> = {
      input_voltage_v: use.input_voltage_v,
      battery_voltage_v: use.battery_nominal_voltage_v,
      duration_s: use.duration_s,
      power_factor: use.power_factor,
      ambient_temperature_c: use.temperature_point === 'ambient' ? use.temperature_c : undefined,
      measurement_point: use.temperature_point,
    };
    for (const c of use.conditions)
      if (
        duplicated[c.key] !== undefined &&
        !(equal(c.value, duplicated[c.key]) || within(duplicated[c.key], c.value) === true)
      )
        throw Error('Installed condition conflicts with the explicit functional input: ' + c.key);
    const record = owners.get(use.instance_id),
      profile = record?.engineering_profile;
    const fn = profile?.functional_model?.functions.find((f) => f.id === use.function_id);
    if (!record || !profile?.source_specification || !fn) {
      add(
        use.id + '.function',
        use.id,
        undefined,
        'Exact instance/function/source contract absent',
        [],
        undefined,
        'FUNCTION_OR_PORT_CONTRACT_GAP',
      );
      continue;
    }
    if (functionalModelErrors(profile).length) throw Error('Invalid source-owned functional model');
    const draft = parseSourceGroundedDraft(profile.source_specification);
    state.set(use.id, { use, record, draft, fn });
    add(
      use.id + '.authority',
      use.id,
      undefined,
      'Manufacturer source and product remain UNREVIEWED; diagnostic success grants no authority',
      fn.source_fact_ids,
      undefined,
      'AUTHORITY_NOT_ADMITTED',
    );
    add(
      use.id + '.interface',
      use.id,
      fn.interfaces.every((i) =>
        record.ports?.some(
          (p) => p.id === i.port_id && p.domain === i.domain && p.direction === i.direction,
        ),
      ) || undefined,
      'Logical function interfaces must resolve in the exact product; pinout remains a separate installed prerequisite',
      fn.source_fact_ids,
    );
    if (fn.interfaces.some((i) => i.physical_terminal_status === 'unknown'))
      add(
        use.id + '.terminals',
        use.id,
        undefined,
        'Physical terminal/pin identity, mating, conductor and protection installation must be specified',
        fn.source_fact_ids,
      );
    const facts = (quantities: string[], domain?: 'dc' | 'ac') =>
      draft.facts.filter(
        (f) => quantities.includes(f.quantity) && (!domain || f.electrical_domain === domain),
      );
    const peak = fn.peak_duty;
    const dutySatisfied =
      peak &&
      use.duration_s !== undefined &&
      use.duration_s > 0 &&
      use.duration_s <= peak.peak_duration_s &&
      use.duty_history &&
      peak.recovery_alternatives.some(
        (a) =>
          use.duty_history!.duration_s >= a.minimum_duration_s &&
          use.duty_history!.fraction_of_continuous <= a.maximum_load_fraction,
      );
    const continuous = (quantities: string[]) =>
      draft.facts.filter(
        (f) =>
          quantities.includes(f.quantity) &&
          f.basis === 'continuous' &&
          functionalFactApplies(f, { ...use, rating_basis: 'continuous' }),
      );
    const qualified = (f: SourceGroundedFact) => {
      if (f.basis !== 'peak' || use.rating_basis !== 'peak' || fn.kind !== 'dc_converter')
        return functionalFactApplies(f, use);
      if (!dutySatisfied || !peak || !continuous(['output_power']).length) return false;
      const unresolved = f.unresolved_conditions.filter((c) => !peakTechnicalGuard(c));
      return functionalFactApplies(
        {
          ...f,
          unresolved_conditions: unresolved,
          ...(f.disposition === 'evidence_ambiguity' && !unresolved.length
            ? { disposition: 'retained_source_fact' as const }
            : {}),
        },
        { ...use, mode: f.mode },
        true,
        true,
      );
    };
    const select = (
      quantities: string[],
      domain?: 'dc' | 'ac',
      bases?: SourceGroundedFact['basis'][],
    ) =>
      facts(quantities, domain).filter((f) => qualified(f) && (!bases || bases.includes(f.basis)));
    const value = (
      quantities: string[],
      domain?: 'dc' | 'ac',
      bases?: SourceGroundedFact['basis'][],
    ) => {
      const fs = select(quantities, domain, bases);
      return fs.length && new Set(fs.map((f) => JSON.stringify(f.normalized))).size === 1
        ? { value: fs[0]!.normalized.value, ids: fs.map((f) => f.id) }
        : undefined;
    };
    const bound = (
      name: string,
      quantities: string[],
      actual: number | undefined,
      direction: 'max' | 'min' | 'within' = 'max',
      domain?: 'dc' | 'ac',
      bases?: SourceGroundedFact['basis'][],
    ) => {
      const q = value(quantities, domain, bases),
        v = q?.value;
      const test =
        actual === undefined || v === undefined
          ? undefined
          : direction === 'within'
            ? within(actual, v)
            : typeof v === 'number'
              ? direction === 'max'
                ? actual <= v
                : actual >= v
              : typeof v === 'object' && 'min' in v
                ? direction === 'max'
                  ? actual <= v.max
                  : actual >= v.min
                : undefined;
      add(
        use.id + '.' + name,
        use.id,
        test,
        q
          ? 'Compared exact condition-qualified source meaning; unrelated unknowns do not erase this predicate'
          : 'Source rating absent, contradictory, unqualified, or context not supplied',
        q?.ids ?? facts(quantities, domain).map((f) => f.id),
        { actual: actual ?? null, source: v ?? null },
        q
          ? undefined
          : facts(quantities, domain).length
            ? 'QUALIFICATION_OR_NORMALIZATION_FAILURE'
            : 'SOURCE_NOT_ESTABLISHED',
      );
      return q;
    };
    const inputV = () =>
      bound(
        'input_voltage',
        ['input_voltage_range'],
        use.input_voltage_v,
        'within',
        fn.kind === 'inverter_charger' && use.mode !== 'inversion' ? 'ac' : 'dc',
      );
    // Nominal class is not an operating setpoint/range (12V chargers legitimately
    // charge above12V). Never combine nominal and operating values as competitors.
    const outputV = () =>
      bound('output_voltage', ['output_voltage_range'], use.output_voltage_v, 'within', 'dc');
    const power = () =>
      bound(
        'real_power',
        ['output_power'],
        use.output_power_w,
        'max',
        undefined,
        use.rating_basis === 'peak' ? ['peak'] : ['continuous', 'operating', 'absolute'],
      );
    const current = (qs: string[]) => {
      if (qs.includes('output_current_range'))
        bound('output_current_range', ['output_current_range'], use.current_a, 'within', 'dc');
      return bound(
        'current',
        qs.filter((q) => q !== 'output_current_range'),
        use.current_a,
        'max',
        'dc',
        use.rating_basis === 'peak' ? ['peak'] : ['continuous', 'operating', 'absolute'],
      );
    };
    if (fn.kind === 'dc_converter') {
      inputV();
      outputV();
      power();
      current(
        use.rating_basis === 'peak'
          ? ['output_current_peak']
          : ['output_current', 'output_current_range'],
      );
      if (use.rating_basis === 'peak') {
        add(
          use.id + '.peak_duration',
          use.id,
          !peak || use.duration_s === undefined
            ? undefined
            : use.duration_s > 0 && use.duration_s <= peak.peak_duration_s,
          'Peak time limit is independent of continuous rating and source qualification',
          peak?.source_fact_ids ?? [],
        );
        add(
          use.id + '.peak_recovery',
          use.id,
          !peak || !use.duty_history
            ? undefined
            : peak.recovery_alternatives.some(
                (a) =>
                  use.duty_history!.duration_s >= a.minimum_duration_s &&
                  use.duty_history!.fraction_of_continuous <= a.maximum_load_fraction,
              ),
          'Explicit preceding load/duration must satisfy a complete source-supported recovery alternative',
          peak?.source_fact_ids ?? [],
        );
        for (const [name, quantities, demand] of [
          ['power', ['output_power'], use.output_power_w],
          ['current', ['output_current'], use.current_a],
        ] as const) {
          const base = continuous([...quantities]);
          const values = base.map((f) => f.normalized.value).filter(numeric);
          const limit =
            peak && values.length && new Set(values).size === 1
              ? values[0]! * peak.peak_fraction_of_continuous
              : undefined;
          if (limit !== undefined)
            calculation(
              use.id + '.peak_' + name + '_limit',
              'Peak bound = applicable continuous bound * source peak fraction',
              { continuous_bound: values[0]!, peak_fraction: peak!.peak_fraction_of_continuous },
              limit,
              name === 'power' ? 'W' : 'A',
              [...base.map((f) => f.id), ...peak!.source_fact_ids],
            );
          add(
            use.id + '.peak_derated_' + name,
            use.id,
            limit === undefined || demand === undefined ? undefined : demand <= limit,
            'Peak magnitude cannot escape the applicable continuous input/thermal derating context',
            [...base.map((f) => f.id), ...(peak?.source_fact_ids ?? [])],
          );
        }
      }
      const direction = value(['internal_power_direction']);
      const forwardOnly =
        direction &&
        typeof direction.value === 'string' &&
        /\bunidirectional\b|\bforward only\b|\breverse (?:power )?flow (?:is )?(?:prohibited|not permitted)\b/i.test(
          direction.value,
        );
      add(
        use.id + '.direction',
        use.id,
        use.direction === 'reverse'
          ? forwardOnly
            ? false
            : undefined
          : use.direction === 'forward'
            ? direction
              ? true
              : undefined
            : undefined,
        'Reverse NO requires explicit unidirectional/prohibited-flow source meaning; a forward input/output label alone leaves reverse capability unknown',
        direction?.ids ?? [],
      );
      if (use.operating_state === 'starting')
        bound('turn_on', ['input_turn_on'], use.input_voltage_v, 'min', 'dc');
      if (use.operating_state === 'running')
        bound('turn_off', ['input_turn_off'], use.input_voltage_v, 'min', 'dc');
      if (use.primary_secondary_tied) {
        const permission = value(['primary_secondary_tie_permission']);
        add(
          use.id + '.primary_secondary_tie',
          use.id,
          permission && typeof permission.value === 'boolean' ? permission.value : undefined,
          'Input/output tie permission is separate from dielectric withstand and galvanic isolation',
          permission?.ids ?? [],
        );
      }
    }
    if (
      (['dc_converter', 'charge_controller'].includes(fn.kind) ||
        (fn.kind === 'inverter_charger' && ['inversion', 'inverting'].includes(use.mode ?? ''))) &&
      use.output_power_w !== undefined &&
      use.output_power_w > 0 &&
      use.input_voltage_v !== undefined &&
      use.input_voltage_v > 0
    ) {
      const e = use.efficiency_assumption;
      if (e && e.fraction > 0 && e.fraction <= 1 && e.rationale.trim()) {
        const inputPower = calculation(
          use.id + '.input_power',
          'Pin = Pout / efficiency',
          { Pout: use.output_power_w, efficiency: e.fraction },
          use.output_power_w / e.fraction,
          'W',
          [],
          [e.rationale],
        );
        const inputCurrent = calculation(
          use.id + '.input_current',
          'Iin = Pin / Vin',
          { Pin: inputPower, Vin: use.input_voltage_v },
          inputPower / use.input_voltage_v,
          'A',
          [],
          [e.rationale],
        );
        if (facts(['input_current_max'], 'dc').length)
          bound('dc_input_current', ['input_current_max'], inputCurrent, 'max', 'dc');
      } else
        add(
          use.id + '.efficiency',
          use.id,
          undefined,
          'Qualified efficiency assumption or applicable measured efficiency required; peak/typical efficiency is not a guaranteed budget',
        );
    }
    if (fn.kind === 'charge_controller') {
      inputV();
      outputV();
      current(['charge_current']);
      if (draft.facts.some((f) => ['max_input_voc', 'nominal_pv_power'].includes(f.quantity)))
        add(
          use.id + '.pv_array',
          use.id,
          context.arrays?.some((a) => a.controller_use_id === use.id) ? true : undefined,
          'Solar source requires explicit physical array, tracker grouping and regulated battery output',
        );
      if (!use.charger_settings)
        add(
          use.id + '.charge_settings',
          use.id,
          undefined,
          'Battery chemistry, voltage/current limits, equalization and temperature compensation require installed settings',
        );
      if (use.optimizer_present) {
        const permission = value(['optimizer_permission']);
        add(
          use.id + '.optimizer',
          use.id,
          permission && typeof permission.value === 'boolean' ? permission.value : undefined,
          'Source optimizer permission must be explicit; controller category does not establish compatibility',
          permission?.ids ?? [],
        );
      }
    }
    if (
      use.output_power_w === 0 &&
      ['dc_converter', 'charge_controller', 'inverter_charger'].includes(fn.kind)
    )
      add(
        use.id + '.idle_input_budget',
        use.id,
        undefined,
        'Zero delivered output does not establish zero input consumption; effective loaded efficiency cannot supply an unsupported idle/off power budget',
      );
    if (fn.kind === 'battery') {
      bound(
        'voltage',
        ['operating_voltage_range'],
        use.output_voltage_v ?? use.input_voltage_v,
        'within',
        'dc',
      );
      current(use.direction === 'reverse' ? ['charge_current'] : ['discharge_current']);
      if (use.rating_basis === 'peak' && use.duration_s === undefined)
        add(
          use.id + '.peak_duration',
          use.id,
          undefined,
          'Peak loading requires explicit duration and source repetition/recovery context',
        );
      const operation = use.direction === 'reverse' ? 'charge' : 'discharge';
      bound(
        'temperature',
        operation === 'charge'
          ? ['battery_cell_charge_range', 'charge_temperature_range_with_heating']
          : ['battery_discharge_range', 'discharge_temperature_range'],
        use.temperature_c,
        'within',
      );
      const ranges = facts(
        operation === 'charge'
          ? ['battery_cell_charge_range']
          : ['battery_discharge_range', 'discharge_temperature_range'],
      );
      const point = ranges
        .flatMap((f) => f.conditions)
        .find((c) => c.key === 'measurement_point')?.value;
      add(
        use.id + '.temperature_point',
        use.id,
        point && use.temperature_point ? point === use.temperature_point : undefined,
        'Temperature sensor location is not ambient by inference',
        ranges.map((f) => f.id),
      );
      for (const [axis, count] of [
        ['series', use.series_count],
        ['parallel', use.parallel_count],
      ] as const) {
        if (count === 1)
          add(
            use.id + '.' + axis,
            use.id,
            true,
            'One native unit does not assert interconnected bank permission',
          );
        else bound(axis, [axis + '_count_max'], count);
      }
      if ((use.series_count ?? 1) > 1 || (use.parallel_count ?? 1) > 1)
        add(
          use.id + '.matched_bank',
          use.id,
          use.matched_bank === true ? true : undefined,
          'Matched model, capacity, state-of-charge and bank wiring must be explicit',
        );
      for (const [name, quantities, actual, dir] of [
        ['high_cutoff', ['bms_high_voltage_cutoff'], use.input_voltage_v, 'max'],
        ['low_cutoff', ['bms_discharge_voltage_cutoff'], use.output_voltage_v, 'min'],
      ] as const)
        bound(name, [...quantities], actual, dir);
      if (facts(['bms_temperature_' + operation + '_cutoff']).length)
        bound('bms_temperature', ['bms_temperature_' + operation + '_cutoff'], use.temperature_c);
      if (use.bms_state?.recovery_requested) {
        // A generic reconnect number does not identify the applicable trip.
        // Require source-owned trip scope before evaluating a reset prerequisite.
        const scopedRestore = select(['bms_reconnect_voltage']).filter((f) =>
          f.conditions.some(
            (c) =>
              c.key === 'trip_kind' &&
              c.unit === 'text' &&
              c.value === use.bms_state?.previous_trip,
          ),
        );
        const restore =
          scopedRestore.length === 1
            ? { value: scopedRestore[0]!.normalized.value, ids: [scopedRestore[0]!.id] }
            : undefined;
        add(
          use.id + '.bms_restore',
          use.id,
          use.bms_state.previous_trip !== 'low_voltage' ||
            !restore ||
            !numeric(restore.value) ||
            use.bms_state.recovery_voltage_v === undefined
            ? undefined
            : use.bms_state.recovery_voltage_v > restore.value,
          'Low-voltage reconnect threshold is a strict voltage prerequisite, not proof of reset sequence, delay or recovery from another trip',
          restore?.ids ?? [],
        );
      }
      const requiresHeater = ranges.some((f) =>
        f.conditions.some((c) => c.key === 'heater_state' && c.value === 'after_heating'),
      );
      if (requiresHeater)
        add(
          use.id + '.heater_ready',
          use.id,
          use.bms_state?.heater_ready === undefined || use.heater_active === undefined
            ? undefined
            : use.bms_state.heater_ready && use.heater_active,
          'A source condition after heating requires explicit installed heater activity and readiness; heater presence alone is insufficient',
          ranges.map((f) => f.id),
        );
      add(
        use.id + '.bms_installation',
        use.id,
        undefined,
        'BMS state, heater prerequisites, recovery behavior and independent external protection require exact installed context; threshold diagnostics alone are not protection approval',
      );
      if (use.bms_state && use.current_a !== undefined && use.current_a > 0)
        add(
          use.id + '.bms_enabled',
          use.id,
          operation === 'charge' ? use.bms_state.charge_enabled : use.bms_state.discharge_enabled,
          'Explicit installed BMS enable state controls the requested direction; this is an installed scenario assumption, not a manufacturer assertion',
        );
      const nominal = record.electrical?.nominal_voltage_v,
        energy = record.battery?.nominal_energy_wh;
      if (numeric(nominal) && use.series_count !== undefined)
        calculation(
          use.id + '.bank_voltage',
          'Vbank = Vunit * seriesCount',
          { Vunit: nominal, seriesCount: use.series_count },
          nominal * use.series_count,
          'V',
          draft.facts.filter((f) => f.quantity === 'nominal_voltage').map((f) => f.id),
          ['Arithmetic only; independent bank permission and matching predicates remain mandatory'],
        );
      if (numeric(energy) && use.series_count !== undefined && use.parallel_count !== undefined)
        calculation(
          use.id + '.bank_energy',
          'Whbank = Whunit * seriesCount * parallelCount',
          { Whunit: energy, seriesCount: use.series_count, parallelCount: use.parallel_count },
          energy * use.series_count * use.parallel_count,
          'Wh',
          draft.facts.filter((f) => f.quantity === 'energy').map((f) => f.id),
          ['Nominal energy is not usable energy, dispatch or series/parallel permission'],
        );
    }
    if (fn.kind === 'inverter_charger') {
      inputV();
      if (use.mode === 'inversion' || use.mode === 'inverting') {
        power();
        bound('apparent_power', ['output_apparent_power'], use.apparent_power_va, 'max', 'ac');
        bound('output_voltage', ['output_voltage_nominal'], use.output_voltage_v, 'within', 'ac');
        const phase = value(['ac_phase'], 'ac');
        add(
          use.id + '.phase',
          use.id,
          phase && use.ac_relationship ? phase.value === use.ac_relationship : undefined,
          'Phase/leg relationship must be source-established, not inferred from120V',
          phase?.ids ?? [],
        );
        if (use.output_power_w !== undefined && use.apparent_power_va !== undefined)
          add(
            use.id + '.power_factor',
            use.id,
            use.power_factor === undefined
              ? undefined
              : use.power_factor > 0 &&
                  use.power_factor <= 1 &&
                  use.output_power_w === use.apparent_power_va * use.power_factor,
            'W and VA remain separate; explicit power factor must reproduce requested real power',
          );
      } else if (use.mode === 'charging') {
        outputV();
        current(['charge_current']);
      } else if (use.mode === 'bypass') {
        bound(
          'transfer_current',
          ['transfer_current', 'transfer_capacity'],
          use.bypass_load_a,
          'max',
          'ac',
        );
        add(
          use.id + '.source',
          use.id,
          use.source_present,
          'Bypass requires the declared installed AC source',
        );
      } else
        add(
          use.id + '.mode',
          use.id,
          undefined,
          'Select inversion, charging or bypass for the exact single physical device',
        );
      if (use.bypass_load_a !== undefined || use.charger_input_a !== undefined) {
        const total =
          use.bypass_load_a === undefined || use.charger_input_a === undefined
            ? undefined
            : calculation(
                use.id + '.shared_ac_current',
                'Iinput = Ibypass + Icharger',
                { Ibypass: use.bypass_load_a, Icharger: use.charger_input_a },
                use.bypass_load_a + use.charger_input_a,
                'A',
                [],
              );
        add(
          use.id + '.source_current',
          use.id,
          total === undefined || use.source_limit_a === undefined
            ? undefined
            : total <= use.source_limit_a,
          'Concurrent charger and pass-through demand must share the same explicitly programmed/source AC current budget',
        );
        bound(
          'input_current',
          ['input_current_max', 'ac_input_current_per_leg'],
          total,
          'max',
          'ac',
        );
      }
      const bond = value(
        use.mode === 'inversion' || use.mode === 'inverting'
          ? ['neutral_bond_inverting']
          : ['neutral_bond_charging'],
      );
      const expectedBond =
        bond && typeof bond.value === 'string'
          ? /\bopens?\b/i.test(bond.value)
            ? 'open'
            : /connected to chassis|bond closes/i.test(bond.value)
              ? 'closed'
              : undefined
          : undefined;
      add(
        use.id + '.neutral_bond',
        use.id,
        expectedBond === undefined || use.neutral_bond_state === undefined
          ? undefined
          : expectedBond === use.neutral_bond_state,
        'Exact source-qualified mode-specific neutral bond state differs from AC protective earth and DC fault/chassis bonding',
        bond?.ids ?? [],
      );
      if (use.source_neutral_bonded !== undefined)
        add(
          use.id + '.source_bond_coordination',
          use.id,
          use.neutral_bond_state === undefined || !use.source_present
            ? undefined
            : use.source_neutral_bonded && use.neutral_bond_state === 'closed'
              ? false
              : undefined,
          'A declared bonded shore source and closed downstream neutral bond cannot be silently treated as an approved neutral/fault topology; remaining return-path and transfer context stays unresolved',
        );
      if (use.ac_loads || use.envelope_demands) {
        const modes =
          profile.ac_modes?.filter(
            (m) => m.kind === (use.mode === 'bypass' ? 'bypass' : 'inversion'),
          ) ?? [];
        const mode = use.profile_ac_mode ?? (modes.length === 1 ? modes[0]!.id : undefined);
        const operating: OperatingScenario = {
          component_id: record.id,
          demands: use.envelope_demands ?? [],
          ...(mode ? { mode } : {}),
          ...(use.ac_loads ? { ac_loads: use.ac_loads } : {}),
          ...(use.source_present === undefined ? {} : { source_present: use.source_present }),
          ...(use.source_relationship ? { source_relationship: use.source_relationship } : {}),
          ...(use.source_line_neutral_v === undefined
            ? {}
            : { source_line_neutral_v: use.source_line_neutral_v }),
          ...(use.source_line_line_v === undefined
            ? {}
            : { source_line_line_v: use.source_line_line_v }),
          ...(use.neutral_current_a === undefined
            ? {}
            : { neutral_current_a: use.neutral_current_a }),
          ...(use.temperature_c === undefined ? {} : { temperature_c: use.temperature_c }),
          ...(use.required_capacity_group_ids
            ? { required_capacity_group_ids: use.required_capacity_group_ids }
            : {}),
        };
        // Existing AC leg/neutral/shared-capacity evaluator remains the owner.
        // Invocation is late: profile -> function -> envelope -> profile is an
        // existing style of runtime cycle; no eager cross-module helper is run.
        const envelope = evaluateEngineeringEnvelope({
          schema_version: 'engineering-envelope-input.v1',
          profiles: [profile as unknown as CurrentEngineeringProfile],
          operating,
        });
        envelope.checks.forEach((c, i) =>
          add(
            use.id + '.operating.' + i + '.' + c.code,
            use.id,
            c.status === 'BLOCKED' ? false : c.status === 'ELIGIBLE' ? true : undefined,
            c.explanation,
            c.evidence_ids,
            { actual: c.actual ?? null, limit: c.limit ?? null, unit: c.unit ?? null },
            c.status === 'UNRESOLVED' ? 'QUALIFICATION_OR_NORMALIZATION_FAILURE' : undefined,
          ),
        );
        for (const c of envelope.calculations)
          calculation(
            use.id + '.operating.' + c.id,
            c.formula,
            c.inputs,
            c.value,
            c.unit,
            c.evidence_ids,
            c.assumptions,
          );
      }
    }
    if (fn.kind === 'monitor') {
      inputV();
      const shunt = use.installed_shunt;
      if (
        shunt &&
        shunt.current_a > 0 &&
        shunt.drop_mv > 0 &&
        use.measured_current_a !== undefined
      ) {
        const drop = calculation(
          use.id + '.shunt_drop',
          'drop_mV = current_A * nominal_drop_mV / nominal_current_A',
          {
            current_A: use.measured_current_a,
            nominal_drop_mV: shunt.drop_mv,
            nominal_current_A: shunt.current_a,
          },
          (use.measured_current_a * shunt.drop_mv) / shunt.current_a,
          'mV',
          [],
          ['Installer-supplied shunt transfer, not a measurement maximum'],
        );
        add(
          use.id + '.shunt_transfer',
          use.id,
          use.measured_drop_mv === undefined ? undefined : use.measured_drop_mv === drop,
          'Installed calibrated transfer compared without borrowing a different reference-shunt maximum',
        );
        add(
          use.id + '.calibration',
          use.id,
          shunt.configured && shunt.zero_calibrated ? true : undefined,
          'Installed shunt A/mV settings and zero calibration required',
        );
      } else
        add(
          use.id + '.shunt_transfer',
          use.id,
          undefined,
          'Actual installed shunt A/mV transfer and measurement required',
        );
      bound(
        'measurement_limit',
        ['shunt_measurement_max'],
        use.measured_current_a === undefined ? undefined : Math.abs(use.measured_current_a),
        'max',
      );
      // A scalar measurement maximum is a magnitude ceiling in either current
      // direction. A published signed interval retains its directional bounds.
      if (facts(['measurement_current_range']).length)
        bound('measurement_range', ['measurement_current_range'], use.measured_current_a, 'within');
      const nominalCurrent = functionalRating(draft, use, ['reference_shunt_current'], false),
        nominalDrop = functionalRating(draft, use, ['reference_shunt_drop'], false);
      add(
        use.id + '.shunt_configuration',
        use.id,
        !shunt || !nominalCurrent || !nominalDrop
          ? undefined
          : shunt.current_a === nominalCurrent.value && shunt.drop_mv === nominalDrop.value
            ? true
            : undefined,
        'Exact nominal transfer may establish configured reference compatibility; a different shunt requires its own source-supported alternative and never borrows a measurement maximum',
        [...(nominalCurrent?.ids ?? []), ...(nominalDrop?.ids ?? [])],
      );
      const accuracy = value(['current_accuracy_percent']),
        a = profile.instrumentation?.accuracy?.find((a) => a.quantity === 'current');
      const applicable =
        accuracy &&
        a &&
        a.electrical_domain === 'dc' &&
        a.basis !== 'unknown' &&
        a.basis === use.accuracy_basis &&
        a.range &&
        use.measured_current_a !== undefined &&
        within(use.measured_current_a, a.range) === true &&
        a.temperature_c &&
        use.temperature_c !== undefined &&
        within(use.temperature_c, a.temperature_c) === true &&
        (a.required_shunt_a === undefined ||
          (shunt?.current_a === a.required_shunt_a && shunt?.drop_mv === a.required_shunt_drop_mv));
      add(
        use.id + '.accuracy',
        use.id,
        applicable && numeric(accuracy.value) && use.required_accuracy_percent !== undefined
          ? accuracy.value <= use.required_accuracy_percent
          : undefined,
        'Accuracy requires source denominator, DC measurement domain, range, reference shunt and applicable temperature; calibration is a separate prerequisite',
        accuracy?.ids ?? [],
      );
      add(
        use.id + '.measurement_path',
        use.id,
        context.connections?.some((c) => c.kind === 'measurement' && c.to_use_id === use.id)
          ? true
          : undefined,
        'Measurement relation must link the same battery/load path; monitor does not provide load current',
      );
    }
    if (fn.kind === 'disconnect' || fn.kind === 'distribution') {
      if (fn.kind === 'disconnect') {
        if (use.automatic_switch) {
          const control = use.automatic_switch;
          const nominalControl = value(['control_nominal_voltage']);
          add(
            use.id + '.control_voltage',
            use.id,
            !nominalControl ||
              !numeric(nominalControl.value) ||
              nominalControl.value !== control.control_voltage_v
              ? undefined
              : true,
            'Nominal control-class agreement is not an operating-voltage range; a different supplied voltage stays unknown without a source-qualified operating bound',
            nominalControl?.ids ?? [],
          );
          bound(
            'control_operating_voltage',
            ['control_operating_voltage_range'],
            control.control_voltage_v,
            'within',
          );
          const supported = value(['switching_modes']);
          let expected: boolean | undefined;
          const used: string[] = [];
          if (supported) {
            if (control.control_mode === 'manual_open') expected = false;
            else if (control.control_mode === 'manual_closed') expected = true;
            else {
              // Sustained-voltage delays are minimum trigger times, distinct
              // from a peak rating's maximum permitted operating duration.
              const triggered = (quantity: string, side: 'min' | 'max') =>
                facts([quantity]).filter((f) => {
                  if (
                    !qualifyEngineeringProperty(f, 'functional-v1').typed ||
                    !numeric(f.normalized.value)
                  )
                    return false;
                  const delay = f.conditions.find((c) => c.key === 'duration_s' && c.unit === 's');
                  if (f.conditions.some((c) => c !== delay)) return false;
                  const duration = delay?.value;
                  return (
                    (duration === undefined ||
                      (numeric(duration) && control.steady_duration_s >= duration)) &&
                    (side === 'min'
                      ? control.sensed_voltage_v >= f.normalized.value
                      : control.sensed_voltage_v <= f.normalized.value)
                  );
                });
              const lock = [
                  ...triggered('lockout_voltage_low', 'max'),
                  ...triggered('lockout_voltage_high', 'min'),
                ],
                open = triggered('open_low_voltage', 'max'),
                close = triggered('combine_voltage', 'min');
              used.push(...[...lock, ...open, ...close].map((f) => f.id));
              if (lock.length || open.length) expected = false;
              else if (close.length) expected = true;
              // With no proven trigger the previous latched state is unknown.
            }
          }
          add(
            use.id + '.automatic_state',
            use.id,
            expected === undefined || use.switch_closed === undefined
              ? undefined
              : expected === use.switch_closed,
            'Source-qualified sustained voltage triggers or explicit manual mode determine contact state; missing history, isolation wiring and malformed operating range remain independent holds',
            [...(supported?.ids ?? []), ...used],
          );
        }
        add(
          use.id + '.switch_state',
          use.id,
          use.switch_closed,
          'An open disconnect interrupts the selected supply path; missing state is unknown',
        );
        bound(
          'contact_current',
          ['contact_current'],
          use.current_a,
          'max',
          'dc',
          use.rating_basis === 'peak' ? ['peak'] : ['continuous'],
        );
        bound('contact_voltage', ['max_contact_voltage'], use.input_voltage_v);
        if (use.switching_under_load)
          bound('live_switching', ['live_switching_current'], use.current_a);
        if (use.prospective_fault_a !== undefined)
          add(
            use.id + '.fault_interruption',
            use.id,
            false,
            'Disconnect/contact carry rating is not an overcurrent protective-device interrupting rating',
          );
      } else {
        bound('branches', ['branch_count'], use.parallel_count);
        add(
          use.id + '.branch_protection',
          use.id,
          undefined,
          'Branch count and recommended upstream fuse do not establish fitted fuse interrupting/current/voltage ratings',
        );
      }
      add(
        use.id + '.conductor_protection',
        use.id,
        undefined,
        'Installed conductor material, gauge, length, ampacity basis, routing/thermal conditions and actual OCPD fault domain required; no standards table invented',
      );
    }
    if (use.protocol !== undefined || use.peer_protocol !== undefined)
      add(
        use.id + '.protocol',
        use.id,
        use.protocol === undefined ||
          use.peer_protocol === undefined ||
          use.electrical_interface === undefined ||
          use.peer_electrical_interface === undefined
          ? undefined
          : use.protocol !== use.peer_protocol ||
              use.electrical_interface !== use.peer_electrical_interface
            ? false
            : undefined,
        'Known declared protocol/interface mismatch fails; matching labels alone remain unresolved pending the existing installed communication relationship/requirements evaluator',
      );
    if (use.requires_isolation) {
      const isolation = value(['galvanic_isolation', 'pv_battery_isolation']);
      add(
        use.id + '.isolation',
        use.id,
        isolation && typeof isolation.value === 'boolean' ? isolation.value : undefined,
        'Explicit functional isolation differs from a dielectric withstand test; absent/held isolation remains unknown',
        isolation?.ids ?? [],
      );
    }
    if (use.input_voltage_v !== undefined) {
      const consumption = select([
        'supply_current_less_than',
        'no_load_current_less_than',
        'standby_current_less_than',
        'self_consumption_less_than',
      ]);
      if (
        consumption.length === 1 &&
        consumption[0]!.normalized.unit === 'mA' &&
        numeric(consumption[0]!.normalized.value)
      ) {
        const f = consumption[0]!,
          current = f.normalized.value as number;
        const amount = calculation(
          use.id + '.supply_power_upper',
          'Psupply < Vin * Ibound_mA / 1000',
          { Vin: use.input_voltage_v, Ibound_mA: current },
          (use.input_voltage_v * current) / 1000,
          'W',
          [f.id],
          ['1000mA =1A; strict upper bound is not exact idle/off energy or zero'],
        );
        calculations[calculations.length - 1]!.relation = 'less_than';
        add(
          use.id + '.supply_draw',
          use.id,
          true,
          'Calculated the applicable source-stated strict current bound at the explicit supply voltage; unknown operating schedules remain unknown',
          [f.id],
          { power_w_upper: amount, relation: 'less_than' },
        );
      }
    }
    if (facts(['altitude_max']).length) bound('altitude', ['altitude_max'], use.altitude_m);
    if (facts(['humidity_max']).length)
      bound('humidity', ['humidity_max'], use.relative_humidity_percent);
    if (facts(['humidity_range']).length)
      bound('humidity_range', ['humidity_range'], use.relative_humidity_percent, 'within');
    if (facts(['mounting_support_mass_min']).length)
      bound('mounting_support', ['mounting_support_mass_min'], use.mounting_support_mass_kg, 'min');
    if (draft.facts.some((f) => f.quantity === 'ambient_temperature_range'))
      bound(
        'ambient',
        ['ambient_temperature_range'],
        use.temperature_point === 'ambient' ? use.temperature_c : undefined,
        'within',
      );
    if (draft.facts.some((f) => f.quantity === 'installed_ambient_max'))
      bound(
        'installed_ambient',
        ['installed_ambient_max'],
        use.temperature_point === 'ambient' ? use.temperature_c : undefined,
        'max',
      );
    for (const side of ['above', 'below', 'left', 'right'] as const)
      if (facts(['clearance_' + side]).length)
        bound('clearance_' + side, ['clearance_' + side], use.clearances_mm?.[side], 'min');
  }
  // System consumers below preserve exact physical instances and reuse these
  // source-owned facts. No connection materializes absent wiring or protection.
  evaluateFunctionalArrays(context, state, owners, add, calculation);
  const occupancies = new Map<string, FunctionalEngineeringUse[]>();
  for (const use of context.uses) {
    const key = use.instance_id + '\0' + use.function_id;
    occupancies.set(key, [...(occupancies.get(key) ?? []), use]);
  }
  for (const uses of occupancies.values())
    if (uses.length > 1)
      add(
        uses[0]!.id + '.shared_occupancy',
        uses[0]!.instance_id,
        undefined,
        'Several simultaneous uses of one physical function require source-owned shared-capacity and operating-mode inventory; separate uses never create independent devices',
      );
  for (const c of context.connections ?? []) {
    const from = state.get(c.from_use_id),
      to = state.get(c.to_use_id);
    if (!from || !to) throw Error('Functional connection references a missing use');
    const fp = from.fn.interfaces.find((i) => i.port_id === c.from_port_id),
      tp = to.fn.interfaces.find((i) => i.port_id === c.to_port_id);
    if (!fp || !tp) throw Error('Functional connection references a missing interface');
    add(
      c.id + '.domain',
      c.id,
      fp.domain === tp.domain,
      'Physical electrical domains must match; a wire does not convert voltage',
      [...from.fn.source_fact_ids, ...to.fn.source_fact_ids],
    );
    if (c.kind === 'measurement')
      add(
        c.id + '.relationship',
        c.id,
        to.fn.kind === 'monitor' && tp.role === 'sense',
        'Sense relationship is separate from the power circuit; no monitor capacity contribution',
      );
    else {
      add(
        c.id + '.direction',
        c.id,
        fp.direction !== 'input' && tp.direction !== 'output',
        'Output-to-input power flow must follow the exact functional interface directions',
      );
      const voltageFrom = from.use.output_voltage_v,
        voltageTo = to.use.input_voltage_v;
      add(
        c.id + '.voltage',
        c.id,
        voltageFrom === undefined || voltageTo === undefined
          ? undefined
          : voltageFrom === voltageTo,
        'Selected connected boundary voltages must agree; domain names alone are insufficient',
      );
      if (c.kind === 'charging') {
        add(
          c.id + '.regulated_charge',
          c.id,
          from.fn.kind === 'charge_controller' || from.fn.kind === 'inverter_charger',
          'Variable PV source is not a regulated battery charger',
        );
        const settings = from.use.charger_settings;
        const maximum = functionalRating(to.draft, to.use, ['charge_voltage_max'], false);
        const band = functionalRating(to.draft, to.use, ['bulk_absorption_range'], false);
        add(
          c.id + '.charge_voltage',
          c.id,
          !settings || !maximum || !numeric(maximum.value)
            ? undefined
            : settings.max_voltage_v <= maximum.value,
          'Configured charger ceiling compared with source-stated battery maximum; a hard negative survives missing BMS evidence',
          maximum?.ids ?? [],
        );
        add(
          c.id + '.charge_setpoint',
          c.id,
          !settings || !band ? undefined : within(settings.max_voltage_v, band.value),
          'Configured absorption voltage must satisfy the exact battery charge domain',
          band?.ids ?? [],
        );
        const chemistry = functionalRating(to.draft, to.use, ['chemistry'], false);
        add(
          c.id + '.chemistry',
          c.id,
          !settings || !chemistry || typeof chemistry.value !== 'string'
            ? undefined
            : chemistry.value.toLowerCase() === settings.chemistry.toLowerCase(),
          'Explicit battery chemistry and configured charger chemistry must agree; category/model names supply neither',
          chemistry?.ids ?? [],
        );
        const currentLimit = to.draft.facts.filter(
          (f) =>
            f.quantity === 'charge_current' &&
            ['continuous', 'absolute', 'operating'].includes(f.basis) &&
            functionalFactApplies(f, to.use, false),
        );
        const limits = currentLimit.map((f) => f.normalized.value).filter(numeric);
        add(
          c.id + '.charge_current',
          c.id,
          !settings || !limits.length || new Set(limits).size !== 1
            ? undefined
            : settings.max_current_a <= limits[0]!,
          'Continuous battery charge acceptance is distinct from recommended current or BMS trip/peak rating',
          currentLimit.map((f) => f.id),
        );
        add(
          c.id + '.acceptance',
          c.id,
          undefined,
          'Independent BMS state, thermal prerequisite, settings and installation gates remain mandatory; numeric voltage/current matches do not certify charging',
        );
      }
    }
    add(
      c.id + '.installation',
      c.id,
      undefined,
      'Explicit functional connection still requires actual terminal, wire, protection, thermal and bonding evidence',
    );
  }
  return {
    version: FUNCTIONAL_ENGINEERING_VERSION,
    rule_data: structuredClone(functionalRuleData),
    diagnostic_status: checks.some((c) => c.truth === 'NO')
      ? 'BLOCKED'
      : checks.some((c) => c.truth === 'UNKNOWN') || !checks.length
        ? 'UNRESOLVED'
        : 'SATISFIED',
    authority: 'PROVISIONAL_DIAGNOSTIC_ONLY',
    checks,
    calculations,
  };
}

function evaluateFunctionalArrays(
  context: FunctionalEngineeringContext,
  states: Map<
    string,
    {
      use: FunctionalEngineeringUse;
      record: LegacyRecord;
      draft: SourceGroundedDraft;
      fn: EngineeringFunction;
    }
  >,
  owners: Map<string, LegacyRecord | undefined>,
  add: (
    id: string,
    subject: string,
    test: boolean | undefined,
    reason: string,
    fact_ids?: string[],
    inputs?: unknown,
    cause?: FunctionalEngineeringCheck['cause'],
  ) => void,
  calculate: (
    id: string,
    formula: string,
    inputs: Record<string, number>,
    value: number,
    unit: string,
    ids: string[],
    assumptions?: string[],
  ) => number,
) {
  for (const array of context.arrays ?? []) {
    const controller = states.get(array.controller_use_id);
    if (!controller || controller.fn.kind !== 'charge_controller')
      throw Error('PV array requires an exact charge-controller use');
    if (
      array.operating_input_voltage_v !== undefined &&
      controller.use.input_voltage_v !== undefined &&
      array.operating_input_voltage_v !== controller.use.input_voltage_v
    )
      throw Error('Conflicting array/controller operating input voltage');
    const operatingInputVoltage = array.operating_input_voltage_v ?? controller.use.input_voltage_v;
    if (
      (context.arrays ?? []).filter(
        (a) => states.get(a.controller_use_id)?.use.instance_id === controller.use.instance_id,
      ).length !== 1
    )
      throw Error(
        'One physical controller input budget cannot be split into independently evaluated arrays',
      );
    const used = new Set<string>(),
      groups = new Map<
        string,
        { voc: number; vmp: number; isc: number; imp: number; power: number; ids: string[] }[]
      >();
    for (const string of array.strings) {
      if (!string.module_instance_ids.length) throw Error('Empty PV string');
      let voc = 0,
        vmp = 0,
        power = 0,
        isc: number | undefined,
        imp: number | undefined,
        complete = true;
      const ids: string[] = [];
      for (const instance of string.module_instance_ids) {
        if (used.has(instance)) throw Error('Physical PV module reused across strings');
        used.add(instance);
        const record = owners.get(instance),
          profile = record?.engineering_profile,
          pv = profile?.pv;
        if (!record || !profile?.functional_model?.functions.some((f) => f.kind === 'pv_source'))
          throw Error('PV inventory references a missing/non-source physical module');
        if (
          !pv?.voc_v ||
          !pv.vmp_v ||
          !pv.isc_a ||
          !pv.imp_a ||
          !pv.pmax_w ||
          !pv.reference_cell_c ||
          !pv.irradiance_w_m2 ||
          !pv.spectrum
        ) {
          complete = false;
          continue;
        }
        const quantities = [
          ['voc_v', 'pv_voc'],
          ['vmp_v', 'pv_vmp'],
          ['isc_a', 'pv_isc'],
          ['imp_a', 'pv_imp'],
          ['pmax_w', 'pv_pmax'],
        ] as const;
        const sourceBound = quantities.every(
          ([key, quantity]) =>
            pv[key]!.evidence_ids.length > 0 &&
            pv[key]!.evidence_ids.every((id) =>
              profile.source_specification?.facts.some(
                (f) =>
                  f.id === id &&
                  f.quantity === quantity &&
                  f.normalized.unit === pv[key]!.unit &&
                  f.normalized.value === pv[key]!.value &&
                  qualifyEngineeringProperty(f, 'functional-v1').typed,
              ),
            ),
        );
        if (!sourceBound) {
          complete = false;
          add(
            array.id + '.' + instance + '.source_binding',
            array.id,
            undefined,
            'Typed PV values must equal their exact owned source assertions; a compatible schema/evidence ID alone is insufficient',
            [],
            undefined,
            'QUALIFICATION_OR_NORMALIZATION_FAILURE',
          );
          continue;
        }
        const reference =
          array.cell_temperature_c === pv.reference_cell_c.value &&
          array.irradiance_w_m2 === pv.irradiance_w_m2.value &&
          array.spectrum === pv.spectrum.value;
        let moduleVoc: number | undefined = reference ? pv.voc_v.value : undefined;
        const coefficient = pv.coefficients?.voc;
        if (
          !reference &&
          array.cell_temperature_c !== undefined &&
          coefficient?.cell_domain_c &&
          array.cell_temperature_c >= coefficient.cell_domain_c.min &&
          array.cell_temperature_c <= coefficient.cell_domain_c.max
        ) {
          const delta = array.cell_temperature_c - pv.reference_cell_c.value;
          moduleVoc =
            coefficient.unit === 'V/K'
              ? pv.voc_v.value + coefficient.value * delta
              : pv.voc_v.value *
                (1 + (coefficient.value * delta) / (coefficient.unit === 'percent/K' ? 100 : 1));
        }
        add(
          array.id + '.' + instance + '.cold_voc',
          array.id,
          moduleVoc === undefined ? undefined : true,
          'Voc correction requires the published coefficient validity domain; no beta-Vmp or coefficient extrapolation',
          [...pv.voc_v.evidence_ids, ...(coefficient?.evidence_ids ?? [])],
        );
        if (moduleVoc === undefined || !reference) complete = false;
        voc += moduleVoc ?? 0;
        vmp += pv.vmp_v.value;
        power += pv.pmax_w.value;
        if (
          (isc !== undefined && isc !== pv.isc_a.value) ||
          (imp !== undefined && imp !== pv.imp_a.value)
        )
          complete = false;
        isc = pv.isc_a.value;
        imp = pv.imp_a.value;
        ids.push(
          ...pv.voc_v.evidence_ids,
          ...pv.vmp_v.evidence_ids,
          ...pv.isc_a.evidence_ids,
          ...pv.imp_a.evidence_ids,
          ...pv.pmax_w.evidence_ids,
        );
      }
      if (!complete || isc === undefined || imp === undefined) {
        add(
          array.id + '.' + string.id,
          array.id,
          undefined,
          'Reference environment, mixed-series current/I-V relationship or coefficient domain unproven',
          ids,
        );
        continue;
      }
      const input = {
        series: string.module_instance_ids.length,
        stringVoc: voc,
        stringVmp: vmp,
        stringIsc: isc,
        stringImp: imp,
        stringPower: power,
      };
      calculate(
        array.id + '.' + string.id + '.voc',
        'Vstring = sum(Vmodule); Istring = Imodule for established identical-current series members',
        input,
        voc,
        'V',
        ids,
      );
      calculate(
        array.id + '.' + string.id + '.vmp',
        'Vmp_string = sum(Vmp_module) at the explicitly identical reference environment',
        input,
        vmp,
        'V',
        ids,
      );
      calculate(
        array.id + '.' + string.id + '.imp',
        'Imp_string = Imp_module for established identical-current series members',
        input,
        imp,
        'A',
        ids,
      );
      const group = groups.get(string.tracker_id) ?? [];
      group.push({ voc, vmp, isc, imp, power, ids });
      groups.set(string.tracker_id, group);
    }
    const allStrings = [...groups.values()].flat();
    let totalIsc = 0,
      totalPower = 0;
    for (const [tracker, strings] of groups) {
      const equalVoltage = strings.every(
        (s) => s.voc === strings[0]!.voc && s.vmp === strings[0]!.vmp,
      );
      if (!equalVoltage) {
        add(
          array.id + '.' + tracker,
          array.id,
          undefined,
          'Unequal parallel-string I/V requires a source-supported model; no equivalent module invented',
        );
        continue;
      }
      const ids = strings.flatMap((s) => s.ids),
        current = strings.reduce((n, s) => n + s.isc, 0),
        power = strings.reduce((n, s) => n + s.power, 0);
      totalIsc += current;
      totalPower += power;
      calculate(
        array.id + '.' + tracker + '.isc',
        'Iarray = sum(Istring)',
        { parallel: strings.length, current },
        current,
        'A',
        ids,
      );
      const mpCurrent = strings.reduce((n, s) => n + s.imp, 0);
      calculate(
        array.id + '.' + tracker + '.imp',
        'Imp_array = sum(Imp_string)',
        { parallel: strings.length, current: mpCurrent },
        mpCurrent,
        'A',
        ids,
      );
      calculate(
        array.id + '.' + tracker + '.pmax',
        'Parray = sum(Pstring)',
        { parallel: strings.length, power },
        power,
        'W',
        ids,
      );
      const fs = controller.draft.facts;
      const qualify = (q: string) =>
        fs.filter(
          (f) =>
            f.quantity === q &&
            qualifyEngineeringProperty(f).typed &&
            f.conditions.every((c) =>
              controller.use.conditions.some(
                (v) =>
                  v.key === c.key &&
                  v.unit === c.unit &&
                  (equal(v.value, c.value) || within(v.value, c.value) === true),
              ),
            ),
        );
      for (const [name, quantity, actual] of [['voc', 'max_input_voc', strings[0]!.voc]] as const) {
        const limits = qualify(quantity);
        const distinct = new Set(limits.map((f) => JSON.stringify(f.normalized)));
        const limit =
          limits.length && distinct.size === 1 && numeric(limits[0]!.normalized.value)
            ? limits[0]!.normalized.value
            : undefined;
        add(
          array.id + '.' + tracker + '.' + name,
          array.id,
          actual === undefined || limit === undefined ? undefined : actual <= limit,
          'Per-owned tracker absolute ceiling; no assumption that it establishes an MPPT operating window',
          [...ids, ...limits.map((f) => f.id)],
          { actual: actual ?? null, limit: limit ?? null },
        );
      }
      const trackerContract = controller.record.engineering_profile?.trackers?.find(
        (t) => t.id === tracker,
      );
      const terminals = array.strings
        .filter((s) => s.tracker_id === tracker)
        .map((s) => s.terminal_id);
      add(
        array.id + '.' + tracker + '.grouping',
        array.id,
        !trackerContract || trackerContract.grouping_status !== 'source_supported'
          ? undefined
          : terminals.every((id) => trackerContract.terminal_ids?.includes(id)) &&
              (strings.length === 1 || trackerContract.input_sharing === 'permitted'),
        'Exact source-owned tracker/terminal grouping and parallel sharing required; an invented label cannot duplicate capacity',
        trackerContract?.evidence_ids ?? [],
      );
      const mode = array.operating_mode;
      const headroom = functionalRating(
        controller.draft,
        controller.use,
        mode === 'start'
          ? ['startup_delta_v', 'startup_headroom']
          : ['running_delta_v', 'running_headroom'],
        false,
      );
      const batteryVoltage = controller.use.output_voltage_v;
      add(
        array.id + '.' + tracker + '.headroom',
        array.id,
        !headroom ||
          !numeric(headroom.value) ||
          batteryVoltage === undefined ||
          operatingInputVoltage === undefined ||
          !mode
          ? undefined
          : operatingInputVoltage >= batteryVoltage + headroom.value,
        'Source-defined start/run headroom compares actual selected PV operating voltage to battery voltage; STC Vmp alone is not an operating-voltage guarantee',
        headroom?.ids ?? [],
      );
      const max = trackerContract?.operating_max_v;
      const operatingLimit =
        trackerContract?.operating_max_basis === 'vmp_envelope' ||
        trackerContract?.operating_max_basis === 'voc_envelope'
          ? max?.value
          : undefined;
      add(
        array.id + '.' + tracker + '.mppt_window',
        array.id,
        operatingInputVoltage === undefined || operatingLimit === undefined
          ? undefined
          : operatingInputVoltage <= operatingLimit &&
              (trackerContract?.operating_min_v
                ? operatingInputVoltage >= trackerContract.operating_min_v.value
                : true),
        'Conditional MPPT window uses only the source-qualified voltage basis; absolute Voc never fills this gate',
        max?.evidence_ids ?? [],
      );
    }
    const inputLimit = functionalRating(controller.draft, controller.use, ['max_input_isc'], false);
    const upperIsc = array.current_upper_factors
      ? totalIsc * array.current_upper_factors.isc
      : undefined;
    const completeArray = allStrings.length === array.strings.length && allStrings.length > 0;
    add(
      array.id + '.whole_input_isc',
      array.id,
      !inputLimit || !numeric(inputLimit.value) || upperIsc === undefined
        ? undefined
        : upperIsc > inputLimit.value
          ? false
          : completeArray
            ? true
            : undefined,
      'Whole-device source-current limit applies to the sum of every explicit string across all tracker labels; incomplete inventory cannot supply a positive total',
      inputLimit?.ids ?? [],
      { upperIsc: upperIsc ?? null, source_limit: inputLimit?.value ?? null },
    );
    const nominal = functionalRating(controller.draft, controller.use, ['nominal_pv_power'], false);
    add(
      array.id + '.power_budget',
      array.id,
      completeArray && nominal && numeric(nominal.value) && totalPower <= nominal.value
        ? true
        : undefined,
      'Nominal/clipping power is not an absolute prohibition; source qualifiers and battery-voltage-specific controller policy govern',
      nominal?.ids ?? [],
    );
    const output = controller.use.output_power_w,
      efficiency = controller.use.efficiency_assumption;
    if (output !== undefined) {
      if (
        efficiency &&
        efficiency.fraction > 0 &&
        efficiency.fraction <= 1 &&
        efficiency.rationale.trim()
      ) {
        const inputPower = calculate(
          array.id + '.required_pv_input',
          'Required PV input power = regulated output demand / project efficiency',
          { output_power_w: output, efficiency: efficiency.fraction },
          output / efficiency.fraction,
          'W',
          [],
          [
            efficiency.rationale,
            'Conditional nominal-reference MPP budget; no source-energy trajectory or actual irradiance guarantee',
          ],
        );
        add(
          array.id + '.regulated_power_balance',
          array.id,
          completeArray ? inputPower <= totalPower : undefined,
          'Regulated output demand must fit the explicit nominal-reference source budget under the named efficiency assumption; incomplete array inventory cannot supply YES',
          allStrings.flatMap((s) => s.ids),
          { required_input_power_w: inputPower, nominal_reference_array_power_w: totalPower },
        );
      } else
        add(
          array.id + '.regulated_power_balance',
          array.id,
          undefined,
          'A regulated output budget needs an explicit efficiency assumption; peak efficiency is not silently used',
        );
    }
  }
}
