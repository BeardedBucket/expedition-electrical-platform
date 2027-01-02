import { covers, intervalContains } from './applicability.js';
import { chargingInstructionChecks } from './charging-instructions.js';
import { electricalRatingRole } from './source-grounded-draft.js';
import { restrictedSourceFact, heldSourceConflicts } from './source-grounded-draft.js';
import { authoredPvPoint } from './authored-pv-point.js';
import { functionalUsesForPath } from './functional-path-use.js';
import { sameEngineeringValue } from './engineering-value.js';
import { deriveNativeBatteryUnit } from './battery-power.js';
import {
  conditionalModeErrors,
  evaluateConditionalMode,
  type ConditionalOperatingMode,
  type InstalledModeState,
} from './conditional-operating-modes.js';
import { evaluateDcReturn, type DcReturnNetwork } from './dc-return-network.js';
import {
  evaluateOperatingHeadroom,
  type OperatingHeadroomPreference,
  type OperatingHeadroomResult,
} from './operating-headroom.js';
import {
  thermalCurveErrors,
  evaluateThermalRatingCurve,
  type ThermalRatingCurve,
} from './thermal-rating-curve.js';
import {
  evaluateCircuitRatingWitness,
  type CircuitRatingWitness,
} from './circuit-rating-witness.js';
import type {
  ComponentLibraryRecord,
  ComponentLogicalPort,
  CapabilityType,
} from './component-library.js';
import type { EngineeringProfile } from './engineering-profile.js';
import {
  evaluateFunctionalEngineering as evaluateV1,
  functionalModelErrors as modelErrorsV1,
} from './engineering-functions-v1.js';
import {
  parseSourceGroundedDraft,
  type SourceGroundedDraft,
  type SourceGroundedFact,
} from './source-grounded-draft.js';
import {
  capacityTestProtocolErrors,
  isInverterNoLoadMeasurement,
  proposedEngineeringPropertyBindings,
  qualifyEngineeringProperty,
  readAuthoredBatteryCeiling,
  sourcePropertyContract,
} from './qualified-engineering-properties.js';
import Ajv2020 from 'ajv/dist/2020.js';
import functionalSchema from '../../../data/schemas/functional-engineering.schema.json' with { type: 'json' };
import functionalRuleData from '../../../data/rules/functional-engineering.json' with { type: 'json' };
import { evaluateEngineeringEnvelope, type OperatingScenario } from './engineering-envelope.js';
import { publishedMeasurementApplicability } from './published-rating-applicability.js';

const Ajv = Ajv2020 as unknown as new (options: object) => {
  compile(schema: unknown): ((v: unknown) => boolean) & { errors?: unknown };
};
const validContext = new Ajv({ strict: false, strictNumbers: true }).compile(functionalSchema);
const validPeakContract = new Ajv({ strict: false, strictNumbers: true }).compile(
  functionalSchema.$defs.model.oneOf[1]!.properties.functions.items.properties.peak_duty,
);
const validAltitudeContract = new Ajv({ strict: false, strictNumbers: true }).compile(
  functionalSchema.$defs.model.oneOf[1]!.properties.functions.items.properties.altitude_thermal,
);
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

export const FUNCTIONAL_ENGINEERING_VERSION = 'functional-engineering.v2';
export const functionalRatingApplicabilityBasis = 'functional-rating-applicability.v1';
export const functionalMeasurementApplicabilityBasis = 'functional-rating-applicability.v2';
export type EngineeringFunctionKind =
  | 'pv_source'
  | 'charge_controller'
  | 'dc_converter'
  | 'battery'
  | 'inverter'
  | 'inverter_charger'
  | 'monitor'
  | 'load'
  | 'disconnect'
  | 'distribution';
export interface EngineeringFunction {
  id: string;
  kind: EngineeringFunctionKind;
  source_fact_ids: string[];
  peak_duty?: PeakDutyContract;
  altitude_thermal?: AltitudeThermalContract;
  thermal_curve?: ThermalRatingCurve;
  operating_modes?: ConditionalOperatingMode[];
  interfaces: {
    role:
      | 'input'
      | 'output'
      | 'battery'
      | 'load'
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
    /** A range identifies an operating mode. Terminal declarations continue
     * to own physical grouping independently of that rating. */
    mode_fact_ids?: string[];
    physical_terminal_group_id?: string;
    /** An electrical interface is not a pinout, connector mate or protection proof. */
    physical_terminal_status: 'source_grouped' | 'unknown';
  }[];
}
export type FunctionalEngineeringModel =
  | {
      version: 'functional-engineering.v1';
      functions: import('./engineering-functions-v1.js').EngineeringFunction[];
    }
  | { version: typeof FUNCTIONAL_ENGINEERING_VERSION; functions: EngineeringFunction[] };
export interface FunctionalEngineeringUse {
  id: string;
  instance_id: string;
  function_id: string;
  /** Exact canonical path when simultaneous modes share a physical function. */
  power_path_id?: string;
  mode_state?: InstalledModeState;
  ac_acceptance_window_v?: { min: number; max: number };
  return_paths?: {
    source_circuit_id: string;
    receiver_circuit_id: string;
    common_terminal_node_id: string;
  };
  /** Explicit installed budget; source-qualified idle draw remains a separate premise. */
  baseline_input_power_w?: number;
  mode?: string;
  charge_profile_mode?: string;
  input_voltage_v?: number;
  output_voltage_v?: number;
  battery_nominal_voltage_v?: number;
  output_power_w?: number;
  frequency_hz?: number;
  apparent_power_va?: number;
  power_factor?: number;
  /** Explicit AC input PF; never borrowed from a different output or mode. */
  input_power_factor?: number;
  current_a?: number;
  /** Project requirements keep a check visible if its supporting publication is withdrawn. */
  required_rating_checks?: (
    | 'ambient'
    | 'maximum_ac_output_current'
    | 'maximum_dc_input_current'
    | 'continuous_dc_draw'
    | 'supply_ceiling'
    | 'no_load_bound'
    | 'battery_terminal_voltage'
    | 'rated_charging_power'
    | 'rated_charging_current'
    | 'charge_operating_envelope'
    | 'rated_discharge_current'
    | 'ac_output_voltage_tolerance'
    | 'ac_frequency'
  )[];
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
  circuit_protection?: CircuitRatingWitness;
  /** Exact battery terminal whose coordinated source protection is evaluated by Phase 3. */
  battery_source_protection_binding_id?: string;
  /** Analytical simultaneous loads, independent of protective-device or wiring evidence. */
  concurrent_branch_currents_a?: number[];
  array_open_circuit_v?: number;
  branch_count?: number;
  branch_circuits?: {
    id: string;
    voltage_v: number;
    current_a: number;
    protection: CircuitRatingWitness;
  }[];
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
  /** An explicitly unbound proposed source supports module arithmetic only. */
  controller_use_id: string | null;
  unavailable_pmax_members?: string[];
  /** Ordered physical members of each explicit series string. No model count expansion. */
  strings: {
    id: string;
    module_instance_ids: string[];
    tracker_id: string | null;
    terminal_id: string | null;
  }[];
  cell_temperature_c?: number;
  cell_temperature_rationale?: string;
  irradiance_w_m2?: number;
  spectrum?: string;
  current_upper_factors?: { isc: number; imp: number; rationale: string };
  operating_input_voltage_v?: number;
  operating_mode?: 'start' | 'run';
}
export interface FunctionalEngineeringContext {
  dc_returns?: DcReturnNetwork;
  headroom_preferences?: OperatingHeadroomPreference[];
  operating_point?: 'electrical-operating-point.v1';
  nameplate_binding?: 'battery-nameplate-reference.v1';
  /** Explicit replay selector for nominal battery interface checks only. */
  battery_interface_basis?: 'battery-interface-voltage.v1';
  /** One physical battery function may have a single active DC side. */
  battery_point_basis?: 'active-battery-point.v1';
  /** A charging function, its two groups and the path can have independent witnesses. */
  solar_path_basis?: 'reviewed-solar-path.v1';
  duty_binding?: 'functional-rating-duty.v1' | 'functional-rating-duty.v2';
  decision_basis?:
    | typeof functionalDecisionBasis
    | typeof separatePowerDecisionBasis
    | typeof referencePowerDecisionBasis;
  version: 'functional-engineering.v1' | typeof FUNCTIONAL_ENGINEERING_VERSION;
  rating_applicability?:
    typeof functionalRatingApplicabilityBasis | typeof functionalMeasurementApplicabilityBasis;
  uses: FunctionalEngineeringUse[];
  arrays?: FunctionalPvArray[];
  connections?: {
    id: string;
    from_use_id: string;
    to_use_id: string;
    kind: 'charging' | 'power' | 'measurement';
    /** Installer-declared sense polarity relative to the linked use's forward direction. */
    measurement_polarity?: 'positive_forward' | 'negative_forward';
    from_port_id: string;
    to_port_id: string;
    installation?: {
      version: 'functional-connection-installation.v1';
      from_terminal_group_id: string;
      to_terminal_group_id: string;
      voltage_v: number;
      current_a: number;
      protection: CircuitRatingWitness;
    };
  }[];
}
export const functionalDecisionBasis = 'functional-decision-obligations.v1';
export const separatePowerDecisionBasis = 'functional-decision-obligations.v2';
// v3 preserves a complete single-string MPP reference separately from tracker permission.
export const referencePowerDecisionBasis = 'functional-decision-obligations.v3';
export interface FunctionalCheckAuthority {
  version: 'functional-authority.v2';
  kind: 'independent_rule' | 'admitted_source' | 'provisional_source' | 'simulation_source';
  component_ids: string[];
  source_fact_ids: string[];
}
/** This is the sole authority conversion used by selection and installation.
 * v1 absence is historical replay, never a permission for newly produced v2. */
export function functionalCheckStatus(
  check: FunctionalEngineeringCheck,
  version: FunctionalEngineeringResult['version'],
): 'blocked' | 'satisfied' | 'unresolved' {
  if (version === 'functional-engineering.v1')
    return check.truth === 'NO' ? 'blocked' : check.truth === 'YES' ? 'satisfied' : 'unresolved';
  if (
    !check.authority ||
    check.authority.kind === 'provisional_source' ||
    check.authority.kind === 'simulation_source'
  )
    return 'unresolved';
  return check.truth === 'NO' ? 'blocked' : check.truth === 'YES' ? 'satisfied' : 'unresolved';
}
export const functionalAuthorityStatus = (result: FunctionalEngineeringResult) =>
  result.checks.some((c) => functionalCheckStatus(c, result.version) === 'blocked')
    ? 'BLOCKED'
    : result.checks.length &&
        result.checks.every((c) => functionalCheckStatus(c, result.version) === 'satisfied')
      ? 'SATISFIED'
      : 'UNRESOLVED';
export interface FunctionalEngineeringCheck {
  id: string;
  subject: string;
  truth: 'YES' | 'NO' | 'UNKNOWN';
  authority?: FunctionalCheckAuthority;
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
  rating_applicability?: {
    readonly selected_fact_ids: readonly string[];
    readonly ratings: readonly {
      readonly fact_id: string;
      readonly basis: SourceGroundedFact['basis'];
      readonly publication: SourceGroundedFact['normalized'];
      readonly state: string;
      readonly conditions: readonly ReturnType<typeof functionalCondition>[];
    }[];
    readonly hard_restriction_fact_ids: readonly string[];
    readonly unresolved_hard_restriction_fact_ids: readonly string[];
    readonly advisory?: 'published_rating_conditions_unstated';
  };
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
  operating_headroom?: OperatingHeadroomResult[];
  evaluation_provenance?: import('./evaluation-authority.js').EvaluationProvenance;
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
  version: 'functional-engineering.v1' | typeof FUNCTIONAL_ENGINEERING_VERSION;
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
  solarcontroller: 'charge_controller',
  converter: 'dc_converter',
  battery: 'battery',
  multifunction: 'inverter_charger',
  inverter: 'inverter',
  dccharger: 'charge_controller',
  monitor: 'monitor',
  load: 'load',
  switch: 'disconnect',
  single_circuit_dc_switch: 'disconnect',
  distribution: 'distribution',
};
const capability: Record<EngineeringFunctionKind, CapabilityType> = {
  pv_source: 'solar_energy_conversion',
  charge_controller: 'charging',
  dc_converter: 'dc_to_dc_conversion',
  battery: 'energy_storage',
  inverter: 'inversion',
  inverter_charger: 'inversion',
  monitor: 'monitoring',
  load: 'load_consumption',
  disconnect: 'distribution',
  distribution: 'distribution',
};
/** The producer explicitly qualifies typed source scope. The engine never parses
 * publisher prose or treats a human-readable hold as a switch. Hold resolutions
 * are bound to exact source snapshots and remain provisional until admission. */
export interface PeakDutyContract {
  version: 'peak-duty.v2';
  source_id: string;
  context_digest: string;
  model: string;
  source_fact_ids: string[];
  rating_fact_ids: string[];
  continuous_rating_fact_ids: string[];
  peak_duration_s: number;
  peak_fraction_of_continuous: number;
  recovery_alternatives: { minimum_duration_s: number; maximum_load_fraction: number }[];
  reference_conditions: SourceGroundedFact['conditions'];
  validity: {
    mode: string;
    domain: 'dc' | 'ac';
    direction: 'input' | 'output';
    conditions: SourceGroundedFact['conditions'];
  };
  unresolved_conditions: string[];
  hold_resolutions: {
    fact_id: string;
    source_conditions: string[];
    resolution: 'duty_and_reference_contract';
  }[];
}
export interface FunctionalProductPreparation {
  version: 'functional-product-preparation.v2';
  peak_duties: PeakDutyContract[];
  altitude_duties?: AltitudeThermalContract[];
  thermal_curves?: ThermalRatingCurve[];
  operating_modes?: {
    function_kind: 'dc_converter' | 'charge_controller';
    modes: ConditionalOperatingMode[];
  }[];
}
/** Source-owned ambient correction, not interpolation of an arbitrary power
 * curve. Units and onset/ceiling come from nominated exact source parameters. */
export interface AltitudeThermalContract {
  version: 'altitude-thermal.v1';
  source_id: string;
  context_digest: string;
  model: string;
  rating_fact_ids: string[];
  onset_fact_id: string;
  ceiling_fact_id: string;
  rate_fact_id: string;
  reference_conditions: SourceGroundedFact['conditions'];
}
function altitudeContractErrors(
  draft: SourceGroundedDraft,
  contract: AltitudeThermalContract,
): string[] {
  const errors: string[] = [];
  if (!validAltitudeContract(contract)) return ['Invalid closed altitude-thermal.v1 contract'];
  const source = draft.sources.find((s) => s.id === contract.source_id);
  const ids = [
    contract.onset_fact_id,
    contract.ceiling_fact_id,
    contract.rate_fact_id,
    ...contract.rating_fact_ids,
  ];
  const facts = ids.map((id) => draft.facts.find((f) => f.id === id));
  if (
    contract.version !== 'altitude-thermal.v1' ||
    !source ||
    source.model !== contract.model ||
    contract.model !== draft.product.model ||
    source.content_digest !== contract.context_digest ||
    !contract.rating_fact_ids.length ||
    new Set(ids).size !== ids.length ||
    facts.some(
      (f) =>
        !f ||
        f.source_id !== source.id ||
        f.context_digest !== source.content_digest ||
        !qualifyEngineeringProperty(f, 'functional-v1').typed,
    )
  )
    return ['Altitude relationship lacks exact qualified source/model/facts'];
  for (const [id, quantity, unit] of [
    [contract.onset_fact_id, 'altitude_derating_start', 'm'],
    [contract.ceiling_fact_id, 'altitude_derating_ceiling', 'm'],
    [contract.rate_fact_id, 'ambient_altitude_reduction', 'degC/km'],
  ]) {
    const f = draft.facts.find((f) => f.id === id)!;
    if (f.conditions.length || f.mode !== 'all')
      errors.push('Altitude parameters must be unconditional for this exact product model');
    if (
      f.quantity !== quantity ||
      f.normalized.unit !== unit ||
      !numeric(f.normalized.value) ||
      f.normalized.value < 0
    )
      errors.push('Invalid altitude parameter/unit');
  }
  const onset = draft.facts.find((f) => f.id === contract.onset_fact_id)!.normalized.value;
  const ceiling = draft.facts.find((f) => f.id === contract.ceiling_fact_id)!.normalized.value;
  if (!numeric(onset) || !numeric(ceiling) || ceiling < onset)
    errors.push('Reversed altitude region');
  const temp = contract.reference_conditions.find(
    (c) => c.key === 'ambient_temperature_c' && c.unit === 'degC',
  );
  const altitude = contract.reference_conditions.find(
    (c) => c.key === 'altitude_m' && c.unit === 'm',
  );
  if (
    contract.reference_conditions.length !== 2 ||
    !temp ||
    typeof temp.value !== 'object' ||
    !('min' in temp.value) ||
    !altitude ||
    typeof altitude.value !== 'object' ||
    !('min' in altitude.value) ||
    altitude.value.max !== onset
  )
    errors.push('Exact reference temperature/altitude region required');
  for (const id of contract.rating_fact_ids) {
    const f = draft.facts.find((f) => f.id === id)!;
    if (
      f.basis !== 'continuous' ||
      f.quantity !== 'output_power' ||
      !contract.reference_conditions.every((c) =>
        f.conditions.some((fc) => sameEngineeringValue(fc, c)),
      )
    )
      errors.push('Altitude rating reference snapshot changed or unsupported');
  }
  return errors;
}
function peakContractErrors(draft: SourceGroundedDraft, peak: PeakDutyContract): string[] {
  const errors: string[] = [];
  if (!validPeakContract(peak)) return ['Invalid closed peak-duty.v2 contract'];
  const source = draft.sources.find((s) => s.id === peak.source_id);
  const owned = (ids: string[]) =>
    ids.length > 0 &&
    new Set(ids).size === ids.length &&
    ids.every((id) =>
      draft.facts.some(
        (f) =>
          f.id === id && f.source_id === peak.source_id && f.context_digest === peak.context_digest,
      ),
    );
  if (
    !source ||
    source.content_digest !== peak.context_digest ||
    source.model !== peak.model ||
    peak.model !== draft.product.model ||
    !owned(peak.source_fact_ids) ||
    !owned(peak.rating_fact_ids) ||
    !owned(peak.continuous_rating_fact_ids)
  )
    errors.push('Peak source scope missing or ambiguous');
  const ratings = draft.facts.filter((f) => peak.rating_fact_ids.includes(f.id));
  if (
    draft.facts.some(
      (f) => peak.source_fact_ids.includes(f.id) && f.disposition === 'evidence_ambiguity',
    ) &&
    !peak.unresolved_conditions.length
  )
    errors.push('Peak pattern source scope is ambiguous');
  const bases = draft.facts.filter((f) => peak.continuous_rating_fact_ids.includes(f.id));
  // A retained held proposal may describe disputed scope; an operative contract
  // must bind both sets of ratings to the same actual operating function.
  if (
    !peak.unresolved_conditions.length &&
    [...ratings, ...bases].some((f) => !peakFactModeApplies(f, peak.validity.mode))
  )
    errors.push('Peak/continuous source operating mode does not cover the duty contract');
  if (
    ratings.some(
      (f) =>
        f.basis !== 'peak' ||
        !['output_power', 'output_current_peak'].includes(f.quantity) ||
        f.electrical_domain !== peak.validity.domain ||
        f.direction !== peak.validity.direction ||
        (f.disposition === 'evidence_ambiguity' && !peak.unresolved_conditions.length),
    )
  )
    errors.push('Peak rating basis/domain/direction/scope unqualified');
  if (
    !bases.some((f) => f.quantity === 'output_power') ||
    bases.some(
      (f) =>
        f.basis !== 'continuous' ||
        !['output_power', 'output_current'].includes(f.quantity) ||
        !qualifyEngineeringProperty(f, 'functional-v1').typed,
    )
  )
    errors.push('Peak requires qualified continuous power basis');
  if (
    !(peak.peak_duration_s > 0) ||
    !(peak.peak_fraction_of_continuous >= 1) ||
    !peak.recovery_alternatives.length ||
    peak.recovery_alternatives.some(
      (a) =>
        !(a.minimum_duration_s > 0) || a.maximum_load_fraction < 0 || a.maximum_load_fraction > 1,
    )
  )
    errors.push('Peak duration/fraction/recovery invalid');
  if (
    new Set(peak.hold_resolutions.map((r) => r.fact_id)).size !== peak.hold_resolutions.length ||
    peak.hold_resolutions.some(
      (r) =>
        !peak.rating_fact_ids.includes(r.fact_id) ||
        !sameEngineeringValue(
          r.source_conditions,
          draft.facts.find((f) => f.id === r.fact_id)?.unresolved_conditions,
        ),
    )
  )
    errors.push('Peak hold resolution is stale or foreign');
  if (
    ratings.some(
      (f) =>
        f.unresolved_conditions.length && !peak.hold_resolutions.some((r) => r.fact_id === f.id),
    )
  )
    errors.push('Unresolved peak source holds remain');
  if (
    peak.reference_conditions.some(
      (c) =>
        !ratings.some((f) => f.conditions.some((r) => sameEngineeringValue(r, c))) ||
        !ratings.some((f) =>
          sourcePropertyContract(
            f.quantity,
            f.normalized.unit,
          )?.functional_reference_conditions?.some((r) => sameEngineeringValue(r, c)),
        ),
    )
  )
    errors.push('Peak reference condition is not a declared rated reference');
  if (
    new Set(peak.reference_conditions.map((c) => c.key)).size !==
      peak.reference_conditions.length ||
    new Set(peak.validity.conditions.map((c) => c.key)).size !== peak.validity.conditions.length
  )
    errors.push('Competing peak conditions');
  return errors;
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
  inverter: [
    ['input', 'dc', 'input'],
    ['ac_output', 'ac', 'output'],
  ],
  inverter_charger: [
    ['battery', 'dc', 'bidirectional'],
    ['ac_input', 'ac', 'input'],
    ['ac_output', 'ac', 'output'],
  ],
  monitor: [
    ['supply', 'dc', 'input'],
    ['sense', 'dc', 'input'],
  ],
  load: [['supply', 'dc', 'input']],
  disconnect: [
    ['contact_a', 'dc', 'bidirectional'],
    ['contact_b', 'dc', 'bidirectional'],
  ],
  distribution: [
    ['input', 'dc', 'input'],
    ['branches', 'dc', 'output'],
  ],
};

type SourceGroup = NonNullable<SourceGroundedDraft['ports']>[number];
type InterfaceRole = EngineeringFunction['interfaces'][number]['role'];

const isFunctionScope = (condition: SourceGroundedFact['conditions'][number]) =>
  condition.key === 'function_scope';

function sourceForFunction(draft: SourceGroundedDraft, kind: EngineeringFunctionKind) {
  // Scope comes from the reviewed publication. Resolve it against the canonical
  // function, before looking at any project inputs or applying duty predicates.
  const facts = draft.facts.flatMap((fact) => {
    if (restrictedSourceFact(fact)) return [];
    const scope = fact.conditions.find(isFunctionScope);
    if (!scope) return [fact];
    return scope.unit === 'text' && scope.value === kind
      ? [
          {
            ...fact,
            conditions: fact.conditions.filter((condition) => !isFunctionScope(condition)),
          },
        ]
      : [];
  });
  return { ...draft, facts };
}

function carriesInterfaceRole(
  draft: SourceGroundedDraft,
  port: SourceGroup,
  kind: EngineeringFunctionKind,
  role?: InterfaceRole,
) {
  const prefix = kind + '.';
  return port.source_fact_ids.some((id) =>
    draft.facts.some(
      (fact) =>
        fact.id === id &&
        fact.quantity === 'functional_terminal_role' &&
        fact.basis === 'descriptive' &&
        fact.normalized.unit === 'text' &&
        fact.mode === 'all' &&
        fact.conditions.length === 0 &&
        fact.unresolved_conditions.length === 0 &&
        typeof fact.normalized.value === 'string' &&
        (role ? fact.normalized.value === prefix + role : fact.normalized.value.startsWith(prefix)),
    ),
  );
}

// A battery connection can physically support both directions while this
// function uses only the charging direction. A separate load output cannot be
// identified by its DC direction, or by matching a battery current numerically.
function ratedTerminalGroup(
  draft: SourceGroundedDraft,
  kind: EngineeringFunctionKind,
  role: InterfaceRole,
) {
  const name = kind + '.' + role;
  const named = (draft.ports ?? []).flatMap((port) => {
    const roles = draft.facts.filter(
      (f) =>
        port.source_fact_ids.includes(f.id) &&
        f.quantity === 'functional_terminal_role' &&
        String(f.normalized.value).startsWith(kind + '.'),
    );
    return roles.some((f) => f.normalized.value === name) ? [{ port, roles }] : [];
  });
  if (named.length !== 1) return undefined;
  const { port, roles } = named[0]!;
  return port.domain === 'dc' &&
    (port.direction === (role === 'input' ? 'input' : 'output') ||
      (role === 'battery' && port.direction === 'bidirectional')) &&
    roles.every(
      (f) =>
        f.normalized.value === name &&
        f.disposition === 'typed_consumer' &&
        f.electrical_domain === port.domain &&
        f.direction === port.direction &&
        f.mode === 'all' &&
        f.conditions.length === 0 &&
        qualifyEngineeringProperty(f, 'functional-v1').typed,
    )
    ? port
    : undefined;
}

// The solar charging function establishes an array obligation, independently
// of how it regulates the supply (e.g. PWM or MPPT). A scoped solar
// function establishes a logical path independent of connector identity. Neither statement supplies Voc,
// tracker limits, array topology or a permission for a vehicle input.
function declaredSolarFunction(draft: SourceGroundedDraft, fn: EngineeringFunction) {
  if (fn.kind !== 'charge_controller') return;
  return draft.facts.find(
    (f) =>
      fn.source_fact_ids.includes(f.id) &&
      f.quantity === 'supported_function' &&
      (f.normalized.value === 'mppt' || f.normalized.value === 'solarcontroller') &&
      f.basis === 'descriptive' &&
      f.mode === 'all' &&
      !f.conditions.length &&
      !f.unresolved_conditions.length &&
      f.disposition !== 'evidence_ambiguity' &&
      !f.engineering_use,
  );
}

/** A publication can identify the solar function, each electrical group and
 * their direction of transfer in four distinct places. Requiring the function
 * row itself to own the connector loses that stronger structural evidence.
 * This joins already reviewed links. It never interprets a narrative, creates
 * a rating, assumes a tracker assignment or grants installation permission. */
function reviewedSolarPath(
  draft: SourceGroundedDraft,
  fn: EngineeringFunction,
  record: ComponentLibraryRecord,
  use: FunctionalEngineeringUse,
) {
  const solar = declaredSolarFunction(draft, fn);
  if (
    !solar ||
    !draft.assertion_basis ||
    !use.power_path_id ||
    use.direction !== 'forward' ||
    normalizedMode(use.mode ?? '') !== 'charge' ||
    (solar.scope?.electrical_interface &&
      solar.scope.electrical_interface !== 'charge_controller.input')
  )
    return;
  const structural = (id: string) =>
    draft.facts.find(
      (f) =>
        f.id === id &&
        (f.disposition === 'retained_source_fact' || f.disposition === 'typed_consumer') &&
        f.basis === 'descriptive' &&
        f.normalized.unit === 'text' &&
        !f.conditions.length &&
        !f.unresolved_conditions.length &&
        !f.engineering_use &&
        !restrictedSourceFact(f),
    );
  if (!structural(solar.id)) return;
  const group = (role: 'input' | 'battery', direction: 'input' | 'output') => {
    const possible = fn.interfaces.filter((i) => i.role === role);
    const port = possible.length === 1 ? possible[0] : undefined;
    if (
      !port ||
      port.domain !== 'dc' ||
      port.direction !== direction ||
      (port.source_mode && port.source_mode !== use.mode) ||
      port.physical_terminal_status !== 'source_grouped'
    )
      return;
    const owned = ownedInterfaceGroup(draft, fn.kind, role, 'dc', direction);
    if (
      !owned ||
      owned.id !== port.physical_terminal_group_id ||
      !carriesInterfaceRole(draft, owned, fn.kind, role) ||
      !record.ports?.some(
        (p) => p.id === port.port_id && p.domain === 'dc' && p.direction === direction,
      )
    )
      return;
    const ids = owned.source_fact_ids.filter((id) =>
      draft.facts.some((f) => f.id === id && f.quantity === 'functional_terminal_role'),
    );
    if (
      !ids.length ||
      !ids.every((id) => {
        const f = structural(id);
        return (
          port.source_fact_ids.includes(id) &&
          f?.direction === direction &&
          f.electrical_domain === 'dc' &&
          f.mode === 'all' &&
          f.normalized.value === fn.kind + '.' + role
        );
      })
    )
      return;
    return { source: owned.id, logical: port.port_id, ids };
  };
  const pv = group('input', 'input'),
    battery = group('battery', 'output');
  if (!pv || !battery) return;
  const path = record.power_paths?.find((p) => p.id === use.power_path_id);
  if (
    !path ||
    path.from_port !== pv.logical ||
    path.to_port !== battery.logical ||
    !record.capabilities?.some(
      (c) =>
        c.id === path.capability_id &&
        c.type === 'solar_energy_conversion' &&
        c.port_ids?.includes(pv.logical) &&
        c.port_ids.includes(battery.logical),
    ) ||
    functionalUsesForPath([use], record, path.id).length !== 1
  )
    return;
  const routes = draft.power_paths?.filter(
    (p) => p.from_port === pv.source && p.to_port === battery.source,
  );
  const link = routes?.length === 1 ? routes[0] : undefined;
  if (
    !link?.source_fact_ids.length ||
    !link.source_fact_ids.every((id) => {
      const f = structural(id);
      return f?.quantity === 'internal_power_direction' && normalizedMode(f.mode) === 'charge';
    })
  )
    return;
  return [...new Set([solar.id, ...pv.ids, ...battery.ids, ...link.source_fact_ids])];
}

function ratedSolarInput(draft: SourceGroundedDraft, fn: EngineeringFunction) {
  const support = declaredSolarFunction(draft, fn);
  if (!support) return;
  const group = ratedTerminalGroup(draft, fn.kind, 'input');
  const solarRole =
    support.scope?.electrical_interface === 'charge_controller.input' &&
    !restrictedSourceFact(support);
  // Keep the historical path interpretation on prior, unscoped drafts.
  if (
    !solarRole &&
    !group &&
    support.normalized.value === 'mppt' &&
    !draft.facts.some((f) =>
      ['rated_charge_current', 'charge_power_limit', 'rated_discharge_current'].includes(
        f.quantity,
      ),
    )
  )
    return;
  const inputs = fn.interfaces.filter((i) => i.role === 'input');
  const input = inputs.length === 1 ? inputs[0] : undefined;
  const bound =
    !!input &&
    input.domain === 'dc' &&
    input.direction === 'input' &&
    (solarRole ||
      (!!group &&
        input.physical_terminal_status === 'source_grouped' &&
        input.physical_terminal_group_id === group.id)) &&
    (!input.source_mode || ['charging', 'charge', 'solar_charging'].includes(input.source_mode));
  return {
    bound,
    tracking: support.normalized.value === 'mppt',
    ids: [support.id, ...(group?.source_fact_ids ?? [])],
  };
}

function ownedInterfaceGroup(
  draft: SourceGroundedDraft,
  kind: EngineeringFunctionKind,
  role: InterfaceRole,
  domain: 'ac' | 'dc',
  direction: SourceGroup['direction'],
): SourceGroup | undefined {
  if (
    kind === 'charge_controller' &&
    (role === 'load' ||
      (role === 'battery' &&
        direction === 'output' &&
        draft.ports?.some(
          (p) => p.direction === 'bidirectional' && carriesInterfaceRole(draft, p, kind, role),
        )))
  )
    return ratedTerminalGroup(draft, kind, role);
  const possible =
    draft.ports?.filter((port) => port.domain === domain && port.direction === direction) ?? [];
  if (possible.some((port) => carriesInterfaceRole(draft, port, kind))) {
    // A common electrical domain and direction cannot distinguish monitor
    // supply from sense, or either side of the same passive contact. Retain
    // the separately reviewed role when it identifies exactly one group.
    const named = possible.filter((port) => carriesInterfaceRole(draft, port, kind, role));
    return named.length === 1 ? named[0] : undefined;
  }
  return possible.length === 1 ? possible[0] : undefined;
}
/** Pure new proposal revision. Original source/draft is never mutated, and this
 * function refuses to silently alter an already admitted record. Electrical role
 * interfaces deliberately do not assert physical terminal identity or pinout. */
export function prepareFunctionalProduct(
  record: ComponentLibraryRecord,
  preparation?: FunctionalProductPreparation,
): ComponentLibraryRecord {
  if (record.verification_status !== 'unverified')
    throw Error('Only unreviewed proposals may be prepared');
  const profile = record.engineering_profile;
  if (!profile?.source_specification) throw Error('Source-owned draft required');
  const sourceDraft = parseSourceGroundedDraft(profile.source_specification);
  const support = sourceDraft.facts.filter(
    (f) => f.quantity === 'supported_function' && !restrictedSourceFact(f),
  );
  const scoped =
    sourceDraft.facts.some((f) => f.conditions.some(isFunctionScope)) ||
    (support.length > 1 &&
      sourceDraft.product.role_proposal !== undefined &&
      support.some((f) => !sourceDraft.product.role_proposal!.source_fact_ids.includes(f.id)));
  const functions: EngineeringFunction[] = support.flatMap((f) => {
    const kind = kinds[String(f.normalized.value)];
    if (!kind) return [];
    const draft = sourceForFunction(sourceDraft, kind);
    const interfaces: EngineeringFunction['interfaces'] = interfaceRoles[kind].map(
      ([role, domain, direction]) => {
        const known = ownedInterfaceGroup(draft, kind, role, domain, direction);
        return {
          role,
          port_id: known
            ? 'source.' + known.id.toLowerCase().replace(/[^a-z0-9._-]/g, '_')
            : (scoped ? 'function.' + kind + '.' : 'function.') + role,
          domain,
          direction,
          source_fact_ids: known?.source_fact_ids ?? [f.id],
          ...(known ? { physical_terminal_group_id: known.id } : {}),
          physical_terminal_status: known ? 'source_grouped' : 'unknown',
        };
      },
    );
    if (kind === 'charge_controller') {
      const load = ratedTerminalGroup(draft, kind, 'load');
      if (load)
        interfaces.push({
          role: 'load',
          port_id: 'source.' + load.id.toLowerCase().replace(/[^a-z0-9._-]/g, '_'),
          domain: 'dc',
          direction: 'output',
          source_fact_ids: load.source_fact_ids,
          physical_terminal_group_id: load.id,
          physical_terminal_status: 'source_grouped',
        });
      const inputFacts = draft.facts.filter(
        (f) =>
          f.quantity === 'input_voltage_range' &&
          f.direction === 'input' &&
          f.electrical_domain === 'dc' &&
          (!draft.assertion_basis ||
            ['all', 'charge', 'charging', 'vehicle_charging', 'solar_charging'].includes(f.mode)),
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
      } else if (draft.assertion_basis && modes.length === 1 && modes[0] !== 'all') {
        const input = interfaces.find((entry) => entry.role === 'input')!;
        input.source_mode = modes[0];
        const owners = inputFacts.map((f) => f.id);
        if (input.physical_terminal_status === 'source_grouped') input.mode_fact_ids = owners;
        else input.source_fact_ids = owners;
      }
    }
    if (preparation && preparation.version !== 'functional-product-preparation.v2')
      throw Error('Unsupported functional preparation');
    const peaks = scoped && kind !== 'dc_converter' ? [] : (preparation?.peak_duties ?? []);
    if (peaks.length > 1 || peaks.some((p) => peakContractErrors(draft, p).length))
      throw Error('Unqualified or competing typed peak contract');
    const peak = kind === 'dc_converter' ? peaks[0] : undefined;
    const altitudeDuties = (preparation?.altitude_duties ?? []).filter(
      (duty) => !scoped || draft.facts.some((fact) => fact.id === duty.onset_fact_id),
    );
    if (
      altitudeDuties.length > 1 ||
      altitudeDuties.some((a) => altitudeContractErrors(draft, a).length)
    )
      throw new TypeError('Unqualified altitude/thermal relationship');
    const altitude = altitudeDuties[0];
    const curves = (preparation?.thermal_curves ?? []).filter((c) => c.function_kind === kind);
    if (curves.length > 1 || curves.some((c) => thermalCurveErrors(draft, c).length))
      throw new TypeError('Unqualified or competing thermal curve');
    const curve = curves[0];
    if (
      curve?.altitude_correction &&
      (!altitude ||
        altitude.source_id !== curve.source_id ||
        altitude.context_digest !== curve.context_digest ||
        !altitude.rating_fact_ids.includes(curve.base_rating_fact_id))
    )
      throw new TypeError('Thermal curve altitude source/rating coupling absent');
    const modeSets = preparation?.operating_modes?.filter((m) => m.function_kind === kind) ?? [];
    if (modeSets.length > 1) throw new TypeError('Competing conditional mode contracts');
    const operatingModes = modeSets[0]?.modes;
    if (operatingModes) {
      if (
        !operatingModes.length ||
        new Set(operatingModes.map((m) => m.id)).size !== operatingModes.length ||
        new Set(operatingModes.map((m) => m.path_id)).size !== operatingModes.length ||
        operatingModes.some(
          (m) =>
            conditionalModeErrors(draft, m).length ||
            !interfaces.some((i) => i.port_id === m.from_port_id) ||
            !interfaces.some((i) => i.port_id === m.to_port_id),
        )
      )
        throw new TypeError('Invalid source-owned conditional mode contract');
      // Both directions must be explicitly source-owned. Merely naming a port
      // bidirectional does not create a mode or permit a reverse path.
      for (const i of interfaces)
        if (
          operatingModes.some((m) => m.from_port_id === i.port_id) &&
          operatingModes.some((m) => m.to_port_id === i.port_id)
        )
          i.direction = 'bidirectional';
    }
    return [
      {
        id: 'function.' + kind,
        kind,
        source_fact_ids: [f.id],
        interfaces,
        ...(peak ? { peak_duty: peak } : {}),
        ...(altitude ? { altitude_thermal: altitude } : {}),
        ...(curve ? { thermal_curve: curve } : {}),
        ...(operatingModes ? { operating_modes: structuredClone(operatingModes) } : {}),
      },
    ];
  });
  const unconditioned = (
    draft: SourceGroundedDraft,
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
    return fs.length && fs.every((f) => sameEngineeringValue(f.normalized, fs[0]!.normalized))
      ? fs[0]!.normalized.value
      : undefined;
  };
  const ports: ComponentLogicalPort[] = functions.flatMap((f) =>
    f.interfaces.map((i) => {
      const draft = sourceForFunction(sourceDraft, f.kind);
      const input = ['input', 'supply', 'ac_input'].includes(i.role);
      const voltage =
        i.role === 'load'
          ? undefined
          : f.kind === 'battery'
            ? (unconditioned(draft, ['system_voltage_class'], 'dc') ??
              unconditioned(draft, ['nominal_voltage'], 'dc'))
            : unconditioned(
                draft,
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
  const distinctPorts = new Map<string, ComponentLogicalPort>();
  for (const port of ports) {
    const existing = distinctPorts.get(port.id);
    if (scoped && existing) {
      if (existing.domain !== port.domain || existing.direction !== port.direction)
        throw Error('Functions disagree about the direction of terminal group: ' + port.id);
      // Distinct function envelopes do not imply a product-wide port rating.
      if (!sameEngineeringValue(existing.voltage_v ?? null, port.voltage_v ?? null)) {
        const common = { ...existing };
        delete common.voltage_v;
        distinctPorts.set(port.id, common);
      }
    } else distinctPorts.set(port.id, port);
  }
  const caps = functions.map((f) => ({
    id: f.id,
    type: capability[f.kind],
    // A dedicated load terminal alone supplies neither a charge path nor
    // evidence of an internal battery-to-load transfer.
    port_ids: f.interfaces.filter((i) => i.role !== 'load').map((i) => i.port_id),
  }));
  const paths = functions.flatMap((f) => {
    const draft = sourceForFunction(sourceDraft, f.kind);
    if (f.operating_modes)
      return f.operating_modes.map((m) => ({
        id: m.path_id,
        capability_id: f.id,
        from_port: m.from_port_id,
        to_port: m.to_port_id,
      }));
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
      const input = ratedSolarInput(draft, f);
      const solar =
        input && !input.tracking
          ? input.bound
          : draft.facts.some((s) => s.quantity === 'max_input_voc') || input?.bound;
      if (input && !solar) return [];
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
    if (f.kind === 'inverter')
      return [
        {
          id: f.id + '.invert',
          capability_id: f.id,
          from_port: port('input'),
          to_port: port('ac_output'),
        },
      ];
    if (f.kind === 'inverter_charger') {
      const transfer = draft.facts.some((f) =>
        ['transfer_current', 'transfer_capacity'].includes(f.quantity),
      );
      if (transfer)
        caps.push({
          id: f.id + '.transfer',
          type: 'ac_transfer',
          port_ids: [port('ac_input'), port('ac_output')],
        });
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
        ...(transfer
          ? [
              {
                id: f.id + '.transfer',
                capability_id: f.id + '.transfer',
                from_port: port('ac_input'),
                to_port: port('ac_output'),
              },
            ]
          : []),
      ];
    }
    return [];
  });
  // The reviewed function names a single circuit with explicit on and
  // off states. A generic disconnect, a duty marking or a bidirectional
  // interface does not establish a conducting relationship on its own.
  const contact =
    functions.length === 1 &&
    functions[0]!.kind === 'disconnect' &&
    support.length === 1 &&
    support[0]!.normalized.value === 'single_circuit_dc_switch' &&
    sourceDraft.product.role_proposal?.product_role === 'disconnect' &&
    sourceDraft.product.role_proposal.source_fact_ids.includes(support[0]!.id) &&
    !record.conductive_relationships &&
    !record.switching &&
    !paths.length
      ? functions[0]
      : undefined;
  const relationship = 'function.single_contact';
  const batteryDraft = sourceForFunction(sourceDraft, 'battery');
  const nominal = unconditioned(batteryDraft, ['nominal_voltage'], 'dc');
  const capacity = batteryDraft.facts.find(
    (f) => f.quantity === 'capacity' && !f.conditions.length && qualifyEngineeringProperty(f).typed,
  )?.normalized.value;
  const energy = batteryDraft.facts.find(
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
    ...(contact
      ? {
          conductive_relationships: [
            {
              id: relationship,
              participants: contact.interfaces.map((i) => ({
                kind: 'port' as const,
                id: i.port_id,
              })),
            },
          ],
          switching: {
            controlled_relationship_ids: [relationship],
            configurations: [
              { id: 'function.off', label: 'OFF', active_relationship_ids: [] },
              { id: 'function.on', label: 'ON', active_relationship_ids: [relationship] },
            ],
          },
        }
      : {}),
    ports: scoped ? [...distinctPorts.values()] : ports,
    capabilities: caps,
    power_paths: paths,
    engineering_profile: {
      ...structuredClone(profile),
      property_bindings: proposedEngineeringPropertyBindings(sourceDraft),
      functional_model: { version: FUNCTIONAL_ENGINEERING_VERSION, functions },
    },
  };
}

export function functionalModelErrors(profile: EngineeringProfile): string[] {
  const model = profile.functional_model;
  if (!model) return [];
  if (model.version === 'functional-engineering.v1') return modelErrorsV1(profile as never);
  const sourceDraft = profile.source_specification;
  if (!sourceDraft) return ['Functional model requires source specification'];
  const errors: string[] = [];
  for (const fact of sourceDraft.facts) {
    const scopes = fact.conditions.filter(isFunctionScope);
    if (
      scopes.length > 0 &&
      (scopes.length !== 1 ||
        scopes[0]!.unit !== 'text' ||
        !model.functions.some((fn) => fn.kind === scopes[0]!.value))
    )
      errors.push('Source fact lacks one exact functional scope: ' + fact.id);
  }
  const ids = new Set<string>();
  for (const fn of model.functions) {
    const draft = sourceForFunction(sourceDraft, fn.kind);
    for (const m of fn.operating_modes ?? []) {
      errors.push(...conditionalModeErrors(draft, m));
      if (
        !['dc_converter', 'charge_controller'].includes(fn.kind) ||
        !fn.interfaces.some((i) => i.port_id === m.from_port_id && i.direction !== 'output') ||
        !fn.interfaces.some((i) => i.port_id === m.to_port_id && i.direction !== 'input')
      )
        errors.push('Conditional mode does not resolve its directed interfaces');
    }
    if (fn.peak_duty) errors.push(...peakContractErrors(draft, fn.peak_duty));
    if (fn.altitude_thermal) errors.push(...altitudeContractErrors(draft, fn.altitude_thermal));
    if (fn.thermal_curve) {
      errors.push(...thermalCurveErrors(draft, fn.thermal_curve));
      if (
        fn.thermal_curve.function_kind !== fn.kind ||
        (fn.thermal_curve.altitude_correction &&
          (!fn.altitude_thermal ||
            fn.altitude_thermal.source_id !== fn.thermal_curve.source_id ||
            fn.altitude_thermal.context_digest !== fn.thermal_curve.context_digest ||
            !fn.altitude_thermal.rating_fact_ids.includes(fn.thermal_curve.base_rating_fact_id)))
      )
        errors.push('Thermal curve function/altitude coupling differs');
    }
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
    const load = fn.kind === 'charge_controller' && ratedTerminalGroup(draft, fn.kind, 'load');
    const loadInterfaces = fn.interfaces.filter((i) => i.role === 'load');
    if (
      loadInterfaces.length !== (load ? 1 : 0) ||
      loadInterfaces.some(
        (i) =>
          !load ||
          i.physical_terminal_group_id !== load.id ||
          i.physical_terminal_status !== 'source_grouped' ||
          i.domain !== 'dc' ||
          i.direction !== 'output',
      )
    )
      errors.push('A controller load output requires its own source terminal role');
    if (
      !roles ||
      roles.some(([role, domain, direction]) => {
        const count = fn.interfaces.filter(
          (i) =>
            i.role === role &&
            i.domain === domain &&
            (i.direction === direction ||
              (!!fn.operating_modes && i.direction === 'bidirectional')),
        ).length;
        return fn.kind === 'charge_controller' && role === 'input' ? count < 1 : count !== 1;
      }) ||
      fn.interfaces.some(
        (i) =>
          i.role !== 'load' &&
          !roles.some(
            ([r, d, v]) =>
              i.role === r &&
              i.domain === d &&
              (i.direction === v || (!!fn.operating_modes && i.direction === 'bidirectional')),
          ),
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
        i.mode_fact_ids
          ? fn.kind !== 'charge_controller' ||
            i.role !== 'input' ||
            i.physical_terminal_status !== 'source_grouped' ||
            !i.source_mode ||
            !i.mode_fact_ids.length ||
            i.mode_fact_ids.some(
              (id) =>
                !draft.facts.some(
                  (f) =>
                    f.id === id &&
                    f.quantity === 'input_voltage_range' &&
                    f.mode === i.source_mode &&
                    f.direction === i.direction &&
                    f.electrical_domain === i.domain &&
                    !restrictedSourceFact(f),
                ),
            )
          : i.source_mode &&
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
            (p.direction === i.direction ||
              (fn.kind === 'charge_controller' &&
                i.role === 'battery' &&
                p.direction === 'bidirectional' &&
                i.direction === 'output' &&
                ratedTerminalGroup(draft, fn.kind, 'battery')?.id === p.id) ||
              (!!fn.operating_modes && i.direction === 'bidirectional')) &&
            i.source_fact_ids.every((id) => p.source_fact_ids.includes(id)),
        )
      )
        errors.push('Physical terminal grouping lacks exact source ownership');
    for (const i of fn.interfaces)
      if (
        i.physical_terminal_status === 'source_grouped' &&
        draft.ports?.some((port) => carriesInterfaceRole(draft, port, fn.kind)) &&
        ownedInterfaceGroup(draft, fn.kind, i.role, i.domain, i.direction)?.id !==
          i.physical_terminal_group_id
      )
        errors.push('Physical terminal grouping disagrees with the explicit source role');
  }
  return errors;
}

const numeric = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const within = (a: unknown, b: unknown): boolean | undefined =>
  typeof a === 'number' && typeof b === 'number'
    ? a === b
    : typeof a === 'number' && b && typeof b === 'object' && 'min' in b && 'max' in b
      ? intervalContains(a, { min: Number(b.min), max: Number(b.max) })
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
// The proposed power path is defined relative to the battery as a source.
// This translation is specific to the battery function. It cannot orient a
// reversible contact or establish an installed direction from a current sign.
export function batteryDirectionForMode(mode?: string) {
  const action = normalizedMode(mode ?? '');
  return action === 'charge' ? 'reverse' : action === 'discharge' ? 'forward' : undefined;
}

/** Construction can mirror a declared discharge onto the same logical port.
 * Current evaluation accepts the equivalent unexpanded observation without
 * writing an extra declaration. A string or bank needs its own binding. */
export function nativeBatteryInterface(fn: EngineeringFunction, use: FunctionalEngineeringUse) {
  const [port] = fn.interfaces;
  return fn.kind === 'battery' &&
    fn.interfaces.length === 1 &&
    port?.role === 'battery' &&
    port.domain === 'dc' &&
    port.direction === 'bidirectional' &&
    use.series_count === 1 &&
    use.parallel_count === 1
    ? port
    : undefined;
}

// Neither the nominal class nor a value on the inactive side can stand in
// for the instantaneous terminal under the stated operating direction.
function activeBatteryPoint(fn: EngineeringFunction, use: FunctionalEngineeringUse) {
  const expected = batteryDirectionForMode(use.mode);
  const port = expected && expected === use.direction ? nativeBatteryInterface(fn, use) : undefined;
  const active = expected === 'reverse' ? use.input_voltage_v : use.output_voltage_v;
  return {
    supported: port && active !== undefined && active > 0 ? true : undefined,
    inputs: {
      mode: use.mode ?? null,
      direction: use.direction ?? null,
      input_voltage_v: use.input_voltage_v ?? null,
      output_voltage_v: use.output_voltage_v ?? null,
      series_count: use.series_count ?? null,
      parallel_count: use.parallel_count ?? null,
      port_id: port?.port_id ?? null,
    },
    evidence: port
      ? [...new Set([...fn.source_fact_ids, ...port.source_fact_ids])]
      : fn.source_fact_ids,
  };
}
// This existing normalized authoring code combines conversion with its peak
// basis. Resolve that exact typed pair, never a publisher-note/suffix grammar.
// `all` is explicit source-wide applicability, not an absent actual use mode.
const peakFactMode = (f: SourceGroundedFact) =>
  f.basis === 'peak' && f.mode === 'dc_conversion_peak' ? 'conversion' : normalizedMode(f.mode);
const peakFactModeApplies = (f: SourceGroundedFact, mode: string | undefined) =>
  mode !== undefined &&
  !['all', 'unknown'].includes(mode) &&
  (f.mode === 'all' || peakFactMode(f) === normalizedMode(mode));
type PublishedCondition = SourceGroundedFact['conditions'][number];

function functionalCondition(
  f: SourceGroundedFact,
  c: PublishedCondition,
  use: FunctionalEngineeringUse,
  qualifiedPeakReference: boolean,
) {
  // Rated-load test points describe the source rating basis. Efficiency and
  // other load-dependent properties retain the actual operating requirement.
  if (
    (f.basis === 'continuous' || qualifiedPeakReference) &&
    sourcePropertyContract(f.quantity, f.normalized.unit)?.functional_reference_conditions?.some(
      (r) => r.key === c.key && r.unit === c.unit && r.value === c.value,
    )
  )
    return { ...c, operating: null, status: 'reference' as const };
  if (c.key === 'ambient_max_c' && c.unit === 'degC' && numeric(c.value)) {
    const ambient = use.temperature_point === 'ambient' ? use.temperature_c : undefined;
    return {
      ...c,
      operating: ambient ?? null,
      status:
        ambient === undefined
          ? ('unconfirmed' as const)
          : ambient <= c.value
            ? ('covered' as const)
            : ('outside_scope' as const),
    };
  }
  const typed: Record<string, { unit: string; value: unknown }> = {
    input_voltage_v: { unit: 'V', value: use.input_voltage_v },
    ...(isInverterNoLoadMeasurement(f)
      ? { output_power_w: { unit: 'W', value: use.output_power_w } }
      : {}),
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
    input_power_factor: { unit: 'fraction', value: use.input_power_factor },
    neutral_bond_configured: { unit: 'boolean', value: use.neutral_bond_configured },
    orientation: { unit: 'text', value: use.orientation },
    phase: { unit: 'text', value: use.source_relationship },
    trip_kind: { unit: 'text', value: use.bms_state?.previous_trip },
  };
  const known = typed[c.key];
  const supplied =
    known?.unit === c.unit && known.value !== undefined
      ? (known.value as PublishedCondition['value'])
      : use.conditions.find((v) => v.key === c.key && v.unit === c.unit)?.value;
  const covered =
    sameEngineeringValue(c.value, supplied) ||
    within(supplied, c.value) === true ||
    (['duration', 'duration_s'].includes(c.key) &&
      c.unit === 's' &&
      numeric(c.value) &&
      numeric(supplied) &&
      supplied >= 0 &&
      supplied <= c.value);
  return {
    ...c,
    operating: supplied ?? null,
    status:
      supplied === undefined
        ? ('unconfirmed' as const)
        : covered
          ? ('covered' as const)
          : ('outside_scope' as const),
  };
}

function functionalModeApplies(
  f: SourceGroundedFact,
  use: FunctionalEngineeringUse,
  functionKind?: EngineeringFunctionKind,
) {
  return (
    use.mode === undefined ||
    normalizedMode(f.mode) === normalizedMode(use.mode) ||
    f.mode === use.charge_profile_mode ||
    ['all', 'mounting', 'battery'].includes(f.mode) ||
    (functionKind === 'monitor' &&
      use.operating_state !== 'off' &&
      ['supply', 'measurement', 'monitoring'].includes(f.mode) &&
      ['supply', 'measurement', 'monitoring'].includes(use.mode)) ||
    (f.quantity === 'input_turn_on' &&
      f.mode === 'turn_on' &&
      use.operating_state === 'starting') ||
    (f.quantity === 'input_turn_off' &&
      f.mode === 'turn_off' &&
      use.operating_state === 'running') ||
    (f.mode === 'charging' && use.mode.endsWith('_charging')) ||
    (f.mode.startsWith('charging_') &&
      normalizedMode(use.mode) === 'charge' &&
      f.conditions.some((c) => c.key === 'phase')) ||
    (f.mode === 'ac_input' && ['charging', 'bypass'].includes(use.mode))
  );
}

function functionalFactApplies(
  f: SourceGroundedFact,
  use: FunctionalEngineeringUse,
  mode = true,
  qualifiedPeakReference = false,
  functionKind?: EngineeringFunctionKind,
) {
  return (
    qualifyEngineeringProperty(f, 'functional-v1').typed &&
    f.conditions.every((condition) => {
      const { status } = functionalCondition(f, condition, use, qualifiedPeakReference);
      return status === 'covered' || status === 'reference';
    }) &&
    (!mode || functionalModeApplies(f, use, functionKind))
  );
}

function functionalRatingTrace(
  facts: readonly SourceGroundedFact[],
  selected: readonly string[],
  use: FunctionalEngineeringUse,
  kind: EngineeringFunctionKind,
  actual: number | undefined,
  comparison: 'max' | 'min' | 'within',
  applicable: (fact: SourceGroundedFact) => boolean,
) {
  const hard = new Map<string, { id: string; value: number }[]>();
  const unconfirmedHard: string[] = [];
  let unstated = false;
  const ratings = facts.map((fact) => {
    const assessed = qualifyEngineeringProperty(fact, 'functional-v1');
    const conditions = fact.conditions.map((c) => functionalCondition(fact, c, use, false));
    const mode = functionalRatingMode(fact, use, kind);
    const selectedFact = selected.includes(fact.id);
    const state = selectedFact
      ? 'applied'
      : !assessed.typed
        ? 'source_unqualified'
        : mode === false
          ? 'different_mode'
          : mode === undefined
            ? 'mode_unconfirmed'
            : conditions.some((c) => c.status === 'outside_scope')
              ? 'outside_scope'
              : conditions.some((c) => c.status === 'unconfirmed')
                ? 'unconfirmed'
                : applicable(fact)
                  ? 'unselected_applicable'
                  : 'other_scope';
    const property = assessed.contract;
    if (
      actual !== undefined &&
      selectedFact &&
      conditions.every(({ status }) => status === 'reference') &&
      ['continuous', 'operating', 'measurement', 'peak'].includes(fact.basis) &&
      property &&
      ['power', 'current', 'apparent_power'].includes(property.dimension)
    )
      unstated = true;
    const value = fact.normalized.value;
    if (
      fact.basis === 'absolute' &&
      property &&
      ((comparison === 'max' && property.predicate === 'at_most') ||
        (comparison === 'min' && property.predicate === 'at_least')) &&
      mode !== false &&
      !conditions.some((c) => c.status === 'outside_scope')
    ) {
      if (assessed.typed && numeric(value) && mode === true && applicable(fact)) {
        const key = property.id + ':' + fact.electrical_domain + ':' + fact.direction;
        const rows = hard.get(key) ?? [];
        rows.push({ id: fact.id, value });
        hard.set(key, rows);
      } else unconfirmedHard.push(fact.id);
    }
    return {
      fact_id: fact.id,
      basis: fact.basis,
      publication: fact.normalized,
      state,
      conditions,
    };
  });
  // An absolute bound can establish an adverse result when another required
  // rating is held. A conflicting set for the same exact quantity cannot.
  const violations = [...hard.values()].flatMap((rows) => {
    const limit = rows[0]!.value;
    if (rows.some(({ value }) => value !== limit)) {
      unconfirmedHard.push(...rows.map(({ id }) => id));
      return [];
    }
    return actual !== undefined && (comparison === 'max' ? actual > limit : actual < limit)
      ? rows.map(({ id }) => id)
      : [];
  });
  return {
    selected_fact_ids: selected,
    ratings,
    hard_restriction_fact_ids: violations,
    unresolved_hard_restriction_fact_ids: unconfirmedHard,
    ...(unstated ? { advisory: 'published_rating_conditions_unstated' as const } : {}),
  };
}

function functionalRatingMode(
  fact: SourceGroundedFact,
  use: FunctionalEngineeringUse,
  kind: EngineeringFunctionKind,
) {
  if (['all', 'mounting', 'battery'].includes(fact.mode)) return true;
  if (!use.mode || use.mode === 'unknown') return undefined;
  if (kind === 'dc_converter' && use.rating_basis === 'peak' && fact.basis === 'peak')
    return functionalModeApplies({ ...fact, mode: peakFactMode(fact) }, use, kind);
  return fact.mode === 'unknown' ? undefined : functionalModeApplies(fact, use, kind);
}

export function declaredFunctionalRatingDuty(
  use: FunctionalEngineeringUse,
): FunctionalEngineeringUse['rating_basis'] {
  const duty = use.conditions.find(({ key }) => key === 'duty');
  return duty?.unit === 'text' && (duty.value === 'continuous' || duty.value === 'peak')
    ? duty.value
    : undefined;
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
  return fs.length && fs.every((f) => sameEngineeringValue(f.normalized, fs[0]!.normalized))
    ? { value: fs[0]!.normalized.value, ids: fs.map((f) => f.id) }
    : undefined;
}

function batteryFunctionalCeiling(
  draft: SourceGroundedDraft,
  use: FunctionalEngineeringUse,
  comparison: string,
) {
  let quantity: string;
  if (comparison === 'current') {
    const mode = normalizedMode(use.mode ?? '');
    if (
      use.rating_basis !== 'continuous' ||
      !(
        (mode === 'charge' && use.direction === 'reverse') ||
        (mode === 'discharge' && use.direction === 'forward')
      )
    )
      return undefined;
    quantity = `continuous_${mode}_current_ceiling`;
  } else if (comparison === 'series' && use.parallel_count === 1) {
    quantity = 'series_count_ceiling';
  } else if (comparison === 'parallel' && use.series_count === 1) {
    quantity = 'parallel_count_ceiling';
  } else return undefined;

  // The authored claim already owns the exact operating category. All claims
  // for this ceiling must agree and qualify. This path never removes holds
  // from an ordinary rating, or infers sharing or combined-bank permission.
  return readAuthoredBatteryCeiling(draft.facts.filter((f) => f.quantity === quantity));
}

function compareBatteryCeiling(
  outer: NonNullable<ReturnType<typeof batteryFunctionalCeiling>>,
  actual: number | undefined,
  applicableRating: number | undefined,
  applicableRatings: readonly number[],
) {
  const conflict = applicableRatings.some((rating) => rating > outer.ceiling);
  const exceeded = actual !== undefined && actual > outer.ceiling;
  const test =
    conflict || actual === undefined
      ? undefined
      : exceeded
        ? false
        : applicableRating === undefined
          ? undefined
          : actual <= applicableRating;
  return {
    test,
    reason: conflict
      ? 'The applicable rating conflicts with the separately established source ceiling'
      : test === undefined
        ? 'The source ceiling is established; an applicable operating rating and explicit demand are required for qualification'
        : exceeded
          ? 'Demand exceeds the separately established source ceiling for this mode'
          : 'Compared the demand with the fully qualified rating inside the source ceiling',
    inputs: {
      actual: actual ?? null,
      source: applicableRating ?? outer.ceiling,
      outer_ceiling: outer.ceiling,
      applicable_rating: applicableRating ?? null,
      limit_scope: 'battery_outer_ceiling',
    },
  };
}

// Compare one unit at the publication's test point, independently of fitted
// duty, temperature and current. The requested Ah cannot be supplied by the
// publication itself or used here to derive bank energy, runtime or SOC.
function batteryTestedCapacity(
  draft: SourceGroundedDraft,
  use: FunctionalEngineeringUse,
  bindings: EngineeringProfile['property_bindings'],
) {
  const minimum = use.conditions.find((c) => c.key === 'minimum_tested_capacity_ah');
  if (!minimum) return;
  const protocol = use.conditions.filter((c) => c.key.startsWith('capacity_test_'));
  const projectErrors = capacityTestProtocolErrors(protocol);
  if (use.direction !== 'forward' || normalizedMode(use.mode ?? '') !== 'discharge')
    projectErrors.push('Explicit forward discharge use required');
  if (minimum.unit !== 'Ah' || !numeric(minimum.value) || minimum.value <= 0)
    projectErrors.push('A positive minimum_tested_capacity_ah in Ah is required');
  const facts = draft.facts.filter((f) => f.quantity === 'tested_capacity');
  const assessments = facts.map((fact) => {
    const { missing } = qualifyEngineeringProperty(fact, 'functional-v1');
    if (
      !bindings?.some(
        (b) => b.fact_id === fact.id && b.property_id === 'battery.tested_capacity_ah',
      )
    )
      missing.push('Missing battery.tested_capacity_ah property binding');
    const conditions = fact.conditions.map((c) => functionalCondition(fact, c, use, false));
    return { fact_id: fact.id, published: fact.normalized, conditions, missing };
  });
  // Multiple test rates are common in one edition. Exclude distinct points,
  // but retain competing or incompletely scoped evidence at this point.
  const relevant = assessments.filter(
    (a) =>
      !a.conditions.some(
        (c) =>
          c.status === 'outside_scope' &&
          protocol.some((p) => p.key === c.key && p.unit === c.unit),
      ),
  );
  const ids = relevant.map((a) => a.fact_id);
  const input = { minimum, protocol, assessments };
  const held = (reason: string, cause: FunctionalEngineeringCheck['cause']) => ({
    truth: undefined,
    reason,
    cause,
    ids,
    input,
  });
  if (projectErrors.length || !numeric(minimum.value))
    return held(projectErrors.join('; '), 'MISSING_INSTALLED_INPUT');
  if (!facts.length)
    return held('No tested_capacity evidence for this battery', 'SOURCE_NOT_ESTABLISHED');
  if (!relevant.length)
    return held(
      'No exact discharge test point for ' +
        [
          ...new Set(
            assessments.flatMap((a) =>
              a.conditions.filter((c) => c.status === 'outside_scope').map((c) => c.key),
            ),
          ),
        ].join(', '),
      'SOURCE_NOT_ESTABLISHED',
    );
  const missing = [...new Set(relevant.flatMap((a) => a.missing))];
  if (missing.length) return held(missing.join('; '), 'QUALIFICATION_OR_NORMALIZATION_FAILURE');
  const tested = relevant[0]!.published.value;
  if (!numeric(tested) || relevant.some((a) => a.published.value !== tested))
    return held(
      'Conflicting published Ah at the same discharge test point',
      'QUALIFICATION_OR_NORMALIZATION_FAILURE',
    );
  const truth = minimum.value <= tested;
  return {
    truth,
    reason: truth
      ? 'One unit meets the requested Ah at the exact discharge test point only'
      : 'Requested minimum Ah exceeds the published capacity at this discharge test point',
    cause: undefined,
    ids,
    input,
  };
}

function referenceBatteryNameplate(draft: SourceGroundedDraft, use: FunctionalEngineeringUse) {
  const temperature = use.conditions.find((c) => c.key === 'nameplate_reference_temperature_c');
  const rate = use.conditions.find((c) => c.key === 'nameplate_reference_discharge_rate');
  if (!temperature && !rate) return undefined;
  const facts = draft.facts.filter((f) => ['capacity', 'energy'].includes(f.quantity));
  const capacity = facts.find((f) => f.quantity === 'capacity');
  const energy = facts.find((f) => f.quantity === 'energy');
  const nominal = functionalRating(draft, use, ['nominal_voltage']);
  const referenceTemperature = capacity?.conditions.find(
    (c) => c.key === 'reference_temperature_c',
  );
  const maximumRate = capacity?.conditions.find((c) => c.key === 'reference_discharge_rate_max');
  const input = {
    temperature_c: temperature?.value ?? null,
    discharge_rate_c: rate?.value ?? null,
    source_temperature_c: referenceTemperature?.value ?? null,
    source_maximum_discharge_rate_c: maximumRate?.value ?? null,
  };
  const ids = [...(nominal?.ids ?? []), ...facts.map((f) => f.id)];
  if (
    facts.length !== 2 ||
    !capacity ||
    !energy ||
    capacity.source_id !== energy.source_id ||
    capacity.conditions.length !== 2 ||
    !sameEngineeringValue(
      [...energy.conditions].sort((a, b) => a.key.localeCompare(b.key)),
      [...capacity.conditions].sort((a, b) => a.key.localeCompare(b.key)),
    ) ||
    !facts.every(
      (f) =>
        f.mode === 'all' &&
        f.basis === 'nominal' &&
        f.electrical_domain === 'dc' &&
        qualifyEngineeringProperty(f).typed,
    ) ||
    referenceTemperature?.unit !== 'degC' ||
    temperature?.unit !== 'degC' ||
    !numeric(temperature.value) ||
    temperature.value !== referenceTemperature.value ||
    maximumRate?.unit !== 'C-rate' ||
    !numeric(maximumRate.value) ||
    rate?.unit !== 'C-rate' ||
    !numeric(rate.value) ||
    rate.value <= 0 ||
    rate.value > maximumRate.value ||
    !numeric(nominal?.value) ||
    !numeric(capacity.normalized.value) ||
    !numeric(energy.normalized.value)
  )
    return { input, ids };
  const result = deriveNativeBatteryUnit({
    nominalVoltageV: nominal.value,
    nominalCapacityAh: capacity.normalized.value,
    nominalEnergyWh: energy.normalized.value,
  });
  return { input, ids, nameplate: result.ok ? result.value : undefined };
}

/** The same conditional evaluator is called by Phase 5 and Phase 3. Its YES is
 * a provisional numeric/functional diagnostic, never a selection authority gate.
 * Each source condition is conjunctive. A project context cannot erase a source
 * hold, supply a missing source property, or reclassify an ambiguous edition. */
export function evaluateFunctionalDiagnostic(
  context: FunctionalEngineeringContext,
  instances: readonly { id: string; component_id: string }[],
  catalog: readonly ComponentLibraryRecord[],
): FunctionalEngineeringResult {
  if (
    (context.version === 'functional-engineering.v1' || !context.decision_basis) &&
    context.arrays?.some(
      (a) =>
        a.controller_use_id === null ||
        a.unavailable_pmax_members ||
        a.strings?.some((s) => s.tracker_id === null),
    )
  )
    throw Error('Unassigned trackers require current functional decision obligations');
  if (context.version === 'functional-engineering.v1')
    return evaluateV1(
      context as never,
      instances,
      catalog as never,
    ) as unknown as FunctionalEngineeringResult;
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
  // The diagnostic copy already scopes IDs to their product. Consult the
  // unfiltered source inventory so a held duplicate cannot create a pass.
  // Its number is never used to erase a known adverse comparison.
  const conflicts = new Map(
    catalog.flatMap((r) => [
      ...heldSourceConflicts(r.engineering_profile?.source_specification?.facts ?? []),
    ]),
  );
  const add = (
    id: string,
    subject: string,
    test: boolean | undefined,
    reason: string,
    fact_ids: string[] = [],
    inputs?: unknown,
    cause?: FunctionalEngineeringCheck['cause'],
    independent = false,
  ) => {
    const contested = fact_ids.flatMap((id) => conflicts.get(id) ?? []);
    if (test === true && contested.length) {
      test = undefined;
      cause = 'QUALIFICATION_OR_NORMALIZATION_FAILURE';
      reason =
        'Resolve the conflicting source assertions before relying on this comparison. ' + reason;
      fact_ids = [...new Set([...fact_ids, ...contested])];
    }
    checks.push({
      id,
      subject,
      authority: {
        version: 'functional-authority.v2',
        kind: independent ? 'independent_rule' : 'provisional_source',
        component_ids: [...new Set([...owners.values()].flatMap((r) => (r ? [r.id] : [])))].sort(),
        source_fact_ids: [...new Set(fact_ids)].sort(),
      },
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
      record: ComponentLibraryRecord;
      draft: SourceGroundedDraft;
      fn: EngineeringFunction;
    }
  >();
  for (const declared of context.uses) {
    const declaredDuty = declared.conditions.find(({ key }) => key === 'duty');
    const textBasis = declaredFunctionalRatingDuty(declared);
    const basis =
      context.duty_binding &&
      (declared.rating_basis ??
        (context.duty_binding === 'functional-rating-duty.v2' && declared.direction === 'reverse'
          ? textBasis
          : undefined));
    if (basis && textBasis && textBasis !== basis)
      throw Error('Installed condition conflicts with the explicit functional input: duty');
    // The typed basis already declares this operating condition. Project it
    // only for evaluation, so the caller's request and published fact stay intact.
    const use: FunctionalEngineeringUse =
      basis && !declaredDuty
        ? {
            ...declared,
            conditions: [...declared.conditions, { key: 'duty', unit: 'text', value: basis }],
          }
        : basis && declared.rating_basis === undefined
          ? { ...declared, rating_basis: basis }
          : declared;
    if (new Set(use.conditions.map((c) => c.key)).size !== use.conditions.length)
      throw Error('Competing installed functional conditions');
    const duplicated: Record<string, number | string | boolean | undefined> = {
      input_voltage_v: use.input_voltage_v,
      battery_voltage_v: use.battery_nominal_voltage_v,
      duration_s: use.duration_s,
      power_factor: use.power_factor,
      input_power_factor: use.input_power_factor,
      neutral_bond_configured: use.neutral_bond_configured,
      ambient_temperature_c: use.temperature_point === 'ambient' ? use.temperature_c : undefined,
      measurement_point: use.temperature_point,
    };
    for (const c of use.conditions)
      if (
        duplicated[c.key] !== undefined &&
        !(
          sameEngineeringValue(c.value, duplicated[c.key]) ||
          within(duplicated[c.key], c.value) === true
        )
      )
        throw Error('Installed condition conflicts with the explicit functional input: ' + c.key);
    const record = owners.get(use.instance_id),
      profile = record?.engineering_profile;
    const model = profile?.functional_model;
    if (model && model.version !== FUNCTIONAL_ENGINEERING_VERSION)
      throw Error(
        'v2 requires explicit re-preparation of the functional model; no silent v1 migration',
      );
    const fn = model?.functions.find((f) => f.id === use.function_id);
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
    const draft = sourceForFunction(
      parseSourceGroundedDraft(profile.source_specification),
      fn.kind,
    );
    state.set(use.id, { use, record, draft, fn });
    add(
      use.id + '.authority',
      use.id,
      undefined,
      'Source authority requires current content-bound canonical verification; diagnostic success grants no authority',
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
    if (use.power_path_id) {
      const path = record.power_paths?.find((p) => p.id === use.power_path_id);
      add(
        use.id + '.active_path_mode',
        use.id,
        !!path &&
          functionalUsesForPath([use], record, use.power_path_id).length === 1 &&
          fn.interfaces.some((i) => i.port_id === path.from_port) &&
          fn.interfaces.some((i) => i.port_id === path.to_port),
        'The declared simultaneous function must use its exact canonical physical path and supported mode',
        fn.source_fact_ids,
      );
    }
    const facts = (quantities: string[], domain?: 'dc' | 'ac') =>
      draft.facts.filter(
        (f) => quantities.includes(f.quantity) && (!domain || f.electrical_domain === domain),
      );
    for (const item of chargingInstructionChecks(fn.kind, use, draft.facts)) {
      add(
        use.id + '.' + item.suffix,
        use.id,
        item.truth,
        item.reason,
        item.ids,
        item.inputs,
        item.cause,
      );
    }
    const altitudeContract = fn.altitude_thermal;
    const altitudeIds = altitudeContract
      ? [
          altitudeContract.onset_fact_id,
          altitudeContract.ceiling_fact_id,
          altitudeContract.rate_fact_id,
          ...altitudeContract.rating_fact_ids,
        ]
      : [];
    const altitudeDatum = (id: string) =>
      draft.facts.find((f) => f.id === id)!.normalized.value as number;
    const onset = altitudeContract ? altitudeDatum(altitudeContract.onset_fact_id) : undefined;
    const ceiling = altitudeContract ? altitudeDatum(altitudeContract.ceiling_fact_id) : undefined;
    const rate = altitudeContract ? altitudeDatum(altitudeContract.rate_fact_id) : undefined;
    const referenceAmbient = altitudeContract?.reference_conditions.find(
      (c) => c.key === 'ambient_temperature_c',
    )?.value as { min: number; max: number } | undefined;
    const temperatureReduction =
      altitudeContract && use.altitude_m !== undefined
        ? calculation(
            use.id + '.altitude_ambient_reduction',
            'ambientReduction_degC = rate_degC_per_km * max(0, altitude_m - onset_m) / 1000',
            { rate_degC_per_km: rate!, altitude_m: use.altitude_m, onset_m: onset! },
            (rate! * Math.max(0, use.altitude_m - onset!)) / 1000,
            'degC',
            altitudeIds,
            ['1000m = 1km; source-stated ambient correction, no power-curve interpolation'],
          )
        : undefined;
    if (altitudeContract) {
      add(
        use.id + '.altitude_scope',
        use.id,
        use.altitude_m === undefined
          ? undefined
          : use.altitude_m >= 0 && use.altitude_m <= ceiling!,
        'Source-owned altitude validity is bounded separately from the thermal correction',
        altitudeIds,
        { actual_altitude_m: use.altitude_m ?? null, ceiling_m: ceiling! },
      );
      add(
        use.id + '.altitude_thermal',
        use.id,
        use.temperature_point !== 'ambient' ||
          use.temperature_c === undefined ||
          temperatureReduction === undefined
          ? undefined
          : use.temperature_c >= referenceAmbient!.min &&
              use.temperature_c <= referenceAmbient!.max - temperatureReduction
            ? true
            : undefined,
        'Membership of the full-rating guarantee after source altitude correction; outside this region requires a source curve or another rating, not a blanket prohibition',
        altitudeIds,
        {
          ambient_c: use.temperature_c ?? null,
          ambient_point: use.temperature_point ?? null,
          reduction_c: temperatureReduction ?? null,
          allowed_min_c: referenceAmbient!.min,
          allowed_max_c:
            temperatureReduction === undefined
              ? null
              : referenceAmbient!.max - temperatureReduction,
        },
      );
    }
    const appliesAtEnvironment = (
      f: SourceGroundedFact,
      operating: FunctionalEngineeringUse = use,
    ) => {
      if (!altitudeContract?.rating_fact_ids.includes(f.id))
        return functionalFactApplies(f, operating, true, false, fn.kind);
      if (
        operating.altitude_m === undefined ||
        operating.altitude_m < 0 ||
        operating.altitude_m > ceiling! ||
        operating.temperature_point !== 'ambient' ||
        operating.temperature_c === undefined
      )
        return false;
      const reduction = (rate! * Math.max(0, operating.altitude_m - onset!)) / 1000;
      if (
        operating.temperature_c < referenceAmbient!.min ||
        operating.temperature_c > referenceAmbient!.max - reduction
      )
        return false;
      return functionalFactApplies(
        {
          ...f,
          conditions: f.conditions.filter(
            (c) =>
              !altitudeContract.reference_conditions.some((ref) => sameEngineeringValue(ref, c)),
          ),
        },
        operating,
        true,
        false,
        fn.kind,
      );
    };
    const peakCandidate = fn.peak_duty;
    const peakModeFacts = draft.facts.filter(
      (f) =>
        peakCandidate?.rating_fact_ids.includes(f.id) ||
        peakCandidate?.continuous_rating_fact_ids.includes(f.id),
    );
    const peakModesApply =
      peakCandidate &&
      use.mode !== undefined &&
      normalizedMode(use.mode) === normalizedMode(peakCandidate.validity.mode) &&
      peakModeFacts.every(
        (f) =>
          peakFactModeApplies(f, peakCandidate.validity.mode) && peakFactModeApplies(f, use.mode),
      );
    const peak =
      peakCandidate &&
      !peakCandidate.unresolved_conditions.length &&
      functionalFactApplies(
        {
          ...draft.facts.find((f) => peakCandidate.continuous_rating_fact_ids.includes(f.id))!,
          mode: peakFactMode(
            draft.facts.find((f) => peakCandidate.continuous_rating_fact_ids.includes(f.id))!,
          ),
          conditions: peakCandidate.validity.conditions,
        },
        use,
      ) &&
      peakModesApply
        ? peakCandidate
        : undefined;
    if (use.rating_basis === 'peak')
      add(
        use.id + '.peak_mode_scope',
        use.id,
        peakModesApply ? true : undefined,
        'Peak and continuous source modes must cover the typed contract and the actual use; absent or competing scope supplies no permission',
        peakModeFacts.map((f) => f.id),
        {
          requested_mode: use.mode ?? null,
          contract_mode: peakCandidate?.validity.mode ?? null,
          source_modes: peakModeFacts.map((f) => ({ fact_id: f.id, basis: f.basis, mode: f.mode })),
        },
        peakModesApply ? undefined : 'QUALIFICATION_OR_NORMALIZATION_FAILURE',
      );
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
          (!peak || peak.continuous_rating_fact_ids.includes(f.id)) &&
          appliesAtEnvironment(f, { ...use, rating_basis: 'continuous' }),
      );
    const qualified = (f: SourceGroundedFact) => {
      if (f.basis !== 'peak' || use.rating_basis !== 'peak' || fn.kind !== 'dc_converter')
        return appliesAtEnvironment(f);
      if (!dutySatisfied || !peak || !continuous(['output_power']).length) return false;
      if (!peak.rating_fact_ids.includes(f.id)) return false;
      const resolution = peak.hold_resolutions.find((r) => r.fact_id === f.id);
      // The typed producer's exact-snapshot resolution covers only this fact.
      // Any added/changed source hold invalidates the contract; no prose is read.
      if (f.unresolved_conditions.length && !resolution) return false;
      return functionalFactApplies(
        {
          ...f,
          mode: peakFactMode(f),
          unresolved_conditions: [],
          conditions: f.conditions.filter(
            (c) => !peak.reference_conditions.some((r) => sameEngineeringValue(r, c)),
          ),
        },
        use,
        true,
        true,
      );
    };
    const select = (
      quantities: string[],
      domain?: 'dc' | 'ac',
      bases?: SourceGroundedFact['basis'][],
    ) =>
      facts(quantities, domain).filter(
        (f) =>
          (!(context.rating_applicability || draft.assertion_basis) ||
            functionalRatingMode(f, use, fn.kind) === true) &&
          qualified(f) &&
          (!bases || bases.includes(f.basis)),
      );
    const curve = fn.thermal_curve;
    const curveTemperature =
      use.temperature_point === 'ambient' &&
      use.temperature_c !== undefined &&
      (!curve?.altitude_correction ||
        (temperatureReduction !== undefined &&
          use.altitude_m !== undefined &&
          use.altitude_m >= 0 &&
          use.altitude_m <= ceiling!))
        ? use.temperature_c + (curve?.altitude_correction ? temperatureReduction! : 0)
        : undefined;
    const curvePoint = curve
      ? evaluateThermalRatingCurve(draft, curve, curveTemperature, (f) =>
          functionalFactApplies(
            curve.altitude_correction
              ? { ...f, conditions: f.conditions.filter((c) => c.key !== 'altitude_m') }
              : f,
            { ...use, rating_basis: 'continuous' },
            true,
            false,
            fn.kind,
          ),
        )
      : undefined;
    const curveIds = curvePoint
      ? [...curvePoint.fact_ids, ...(curve?.altitude_correction ? altitudeIds : [])]
      : [];
    if (curvePoint)
      calculation(
        use.id + '.continuous_thermal_power',
        'P_supported = source_rated_W * (f_left + (f_right - f_left) * (effective_ambient - T_left) / (T_right - T_left))',
        curvePoint.inputs,
        curvePoint.value,
        'W',
        curveIds,
        [
          'Source-stated linear segment only; no extrapolation. Effective ambient includes only the separately source-owned altitude correction.',
        ],
      );
    if (curvePoint && altitudeContract) {
      const thermal = checks.find((c) => c.id === use.id + '.altitude_thermal')!;
      thermal.truth = 'YES';
      thermal.cause = 'SUPPORTED_CONDITIONAL_DIAGNOSTIC';
      thermal.fact_ids = [...new Set(curveIds)];
      thermal.authority!.source_fact_ids = [...thermal.fact_ids].sort();
      thermal.reason =
        'A source-owned derated operating region is established at the actual ambient/altitude point; the separate power/current predicates must still satisfy its calculated ceiling';
      thermal.inputs = {
        curve_power_w: curvePoint.value,
        effective_ambient_c: curveTemperature!,
        full_rating_region_only: false,
      };
    }

    const value = (
      quantities: string[],
      domain?: 'dc' | 'ac',
      bases?: SourceGroundedFact['basis'][],
    ) => {
      const fs = select(quantities, domain, bases);
      const scalar =
        fs.length && fs.every((f) => sameEngineeringValue(f.normalized, fs[0]!.normalized))
          ? { value: fs[0]!.normalized.value, ids: fs.map((f) => f.id) }
          : undefined;
      if (
        curvePoint &&
        quantities.includes('output_power') &&
        (!bases || bases.includes('continuous')) &&
        use.rating_basis !== 'peak' &&
        (!domain ||
          draft.facts.find((f) => f.id === curve!.base_rating_fact_id)!.electrical_domain ===
            domain)
      ) {
        if (fs.length && (!scalar || scalar.value !== curvePoint.value)) return undefined;
        return { value: curvePoint.value, ids: [...(scalar?.ids ?? []), ...curveIds] };
      }
      return scalar;
    };
    const bound = (
      name: string,
      quantities: string[],
      actual: number | undefined,
      direction: 'max' | 'min' | 'within' = 'max',
      domain?: 'dc' | 'ac',
      bases?: SourceGroundedFact['basis'][],
      missingActualReason?: string,
    ) => {
      let q = value(quantities, domain, bases);
      const outer = fn.kind === 'battery' && batteryFunctionalCeiling(draft, use, name);
      if (outer) {
        const applicable = select(quantities, domain, bases);
        const comparison = compareBatteryCeiling(
          outer,
          actual,
          numeric(q?.value) ? q.value : undefined,
          applicable.map((f) => f.normalized.value).filter(numeric),
        );
        add(
          use.id + '.' + name,
          use.id,
          comparison.test,
          comparison.reason,
          [...new Set([...outer.ids, ...applicable.map((f) => f.id)])],
          comparison.inputs,
          comparison.test === undefined && actual !== undefined
            ? 'QUALIFICATION_OR_NORMALIZATION_FAILURE'
            : undefined,
        );
        return q;
      }
      let limitScope = 'published_property';
      // A qualified delivered-power guarantee also establishes its narrower
      // environmental validity region. This does not release a held broad
      // ambient/altitude rating or invent behavior beyond that exact region.
      const conditionKey = (
        { ambient: 'ambient_temperature_c', altitude: 'altitude_m' } as Record<string, string>
      )[name];
      if (!q && conditionKey && use.output_power_w !== undefined) {
        const envelopes = continuous(['output_power']).filter(
          (f) =>
            f.basis === 'continuous' &&
            numeric(f.normalized.value) &&
            f.normalized.value >=
              (use.rating_basis === 'peak' && peak
                ? use.output_power_w! / peak.peak_fraction_of_continuous
                : use.output_power_w!),
        );
        const conditions = envelopes.flatMap((f) =>
          f.conditions
            .filter(
              (c) =>
                c.key === conditionKey &&
                (numeric(c.value) || (typeof c.value === 'object' && 'min' in c.value)),
            )
            .map((c) => ({ f, c })),
        );
        if (conditions.length) {
          const ranges = conditions.map((e) =>
            numeric(e.c.value)
              ? { min: e.c.value, max: e.c.value }
              : (e.c.value as { min: number; max: number }),
          );
          q = {
            value: {
              min: Math.max(...ranges.map((r) => r.min)),
              max: Math.min(...ranges.map((r) => r.max)),
            },
            ids: [...new Set(conditions.map((e) => e.f.id))],
          };
          limitScope = 'qualified_delivered_power_condition';
        }
      }
      if (
        !q &&
        name === 'current' &&
        fn.kind === 'dc_converter' &&
        !draft.facts.some(
          (f) =>
            f.quantity === 'output_current_max' ||
            (f.quantity === 'output_current' && f.basis === 'absolute'),
        ) &&
        use.output_voltage_v !== undefined &&
        use.output_voltage_v > 0
      ) {
        const supportedPower = value(
          ['output_power'],
          undefined,
          use.rating_basis === 'peak' ? ['peak'] : ['continuous'],
        );
        const outputRange = value(['output_voltage_range'], 'dc');
        if (
          supportedPower &&
          numeric(supportedPower.value) &&
          outputRange &&
          within(use.output_voltage_v, outputRange.value) === true
        ) {
          const amps = calculation(
            use.id + '.supported_output_current',
            'Isupported = qualified delivered power / selected output voltage',
            { power_w: supportedPower.value, voltage_v: use.output_voltage_v },
            supportedPower.value / use.output_voltage_v,
            'A',
            [...supportedPower.ids, ...outputRange.ids],
            [
              'Supported current at this exact operating point, not a missing independent absolute current ceiling',
            ],
          );
          q = { value: amps, ids: [...supportedPower.ids, ...outputRange.ids] };
          limitScope = 'qualified_delivered_power_at_output_voltage';
        }
      }
      if (
        !q &&
        name === 'ambient' &&
        curvePoint &&
        use.output_power_w !== undefined &&
        use.output_power_w <= curvePoint.value &&
        use.temperature_point === 'ambient' &&
        use.temperature_c !== undefined
      ) {
        q = { value: { min: use.temperature_c, max: use.temperature_c }, ids: curveIds };
        limitScope = 'qualified_source_curve_at_actual_point';
      }
      if (altitudeContract && name === 'altitude') {
        q = { value: ceiling!, ids: altitudeIds };
        limitScope = 'source_owned_altitude_thermal_region';
      }
      if (altitudeContract && name === 'ambient' && temperatureReduction !== undefined) {
        if (
          q &&
          limitScope === 'published_property' &&
          typeof q.value === 'object' &&
          'min' in q.value
        ) {
          q = {
            value: { min: q.value.min, max: q.value.max - temperatureReduction },
            ids: [...q.ids, ...altitudeIds],
          };
          limitScope = 'source_owned_absolute_ambient_with_altitude_shift';
        } else if (
          use.temperature_point === 'ambient' &&
          use.temperature_c !== undefined &&
          use.temperature_c >= referenceAmbient!.min &&
          use.temperature_c <= referenceAmbient!.max - temperatureReduction
        ) {
          q = {
            value: {
              min: referenceAmbient!.min,
              max: referenceAmbient!.max - temperatureReduction,
            },
            ids: altitudeIds,
          };
          limitScope = 'qualified_delivered_power_condition';
        } else if (limitScope !== 'qualified_source_curve_at_actual_point') q = undefined;
      }
      const v = q?.value;
      // Disagreement is evaluated at the requested point. Retain the complete
      // set of applicable publications and compare each; no replacement range
      // or preferred edition is inferred. A disputed point earns no credit.
      const competing =
        v === undefined &&
        actual !== undefined &&
        direction === 'within' &&
        draft.assertion_basis === 'reviewed-source-assertions.v1'
          ? select(quantities, domain, bases).map((fact) => ({
              fact_id: fact.id,
              value: fact.normalized.value,
              comparison: within(actual, fact.normalized.value) ?? null,
            }))
          : [];
      const agreement =
        competing.length > 1 &&
        typeof competing[0]?.comparison === 'boolean' &&
        competing.every((entry) => entry.comparison === competing[0]!.comparison)
          ? competing[0]!.comparison
          : undefined;
      const compared = competing.length > 1 ? competing : [];
      const comparisonIds = q?.ids ?? compared.map((entry) => entry.fact_id);
      const test =
        v === undefined
          ? agreement
          : actual === undefined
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
      const trace = context.rating_applicability
        ? functionalRatingTrace(
            facts(quantities, domain),
            comparisonIds,
            use,
            fn.kind,
            actual,
            direction,
            qualified,
          )
        : undefined;
      const hardLimits = trace?.hard_restriction_fact_ids ?? [];
      const hardHolds = trace?.unresolved_hard_restriction_fact_ids ?? [];
      const missingConditions =
        context.decision_basis && !q && (name === 'frequency' || name === 'dc_input_current')
          ? [
              ...new Set(
                trace?.ratings.flatMap((rating) =>
                  rating.state === 'unconfirmed'
                    ? rating.conditions
                        .filter(({ status }) => status === 'unconfirmed')
                        .map(({ key }) => key)
                    : [],
                ),
              ),
            ].sort()
          : [];
      add(
        use.id + '.' + name,
        use.id,
        hardLimits.length ? false : hardHolds.length && test === true ? undefined : test,
        hardLimits.length
          ? 'The exact operating point exceeds an independently applicable published hard restriction.'
          : hardHolds.length && test === true
            ? 'Applicability of an independent mandatory source restriction remains unresolved.'
            : actual === undefined && missingActualReason
              ? missingActualReason
              : missingConditions.length
                ? 'The published rating requires independent operating evidence for ' +
                  missingConditions.join(', ') +
                  '.'
                : compared.length
                  ? agreement === undefined
                    ? 'Applicable source assertions disagree at this operating point.'
                    : 'Every applicable source assertion yields the same comparison at this point.'
                  : q
                    ? 'Compared exact condition-qualified source meaning; unrelated unknowns do not erase this predicate'
                    : 'Source rating absent, contradictory, unqualified, or context not supplied',
        hardLimits.length || hardHolds.length
          ? [...new Set([...hardLimits, ...hardHolds, ...comparisonIds])]
          : comparisonIds.length
            ? comparisonIds
            : facts(quantities, domain).map((f) => f.id),
        {
          actual: actual ?? null,
          source: v ?? null,
          ...(compared.length ? { source_comparisons: compared } : {}),
          ...(context.headroom_preferences ? { comparison: direction } : {}),
          ...(limitScope === 'published_property' ? {} : { limit_scope: limitScope }),
        },
        hardHolds.length && test === true && !hardLimits.length
          ? 'QUALIFICATION_OR_NORMALIZATION_FAILURE'
          : actual === undefined && missingActualReason
            ? 'MISSING_INSTALLED_INPUT'
            : hardLimits.length || q || agreement !== undefined
              ? undefined
              : facts(quantities, domain).length
                ? 'QUALIFICATION_OR_NORMALIZATION_FAILURE'
                : 'SOURCE_NOT_ESTABLISHED',
      );
      if (trace) checks.at(-1)!.rating_applicability = trace;
      return q;
    };
    const inputV = () => {
      if (
        fn.kind === 'inverter_charger' &&
        !['inversion', 'inverting'].includes(use.mode ?? '') &&
        facts(['ac_input_acceptance_programming_range'], 'ac').length
      ) {
        const source = value(['ac_input_acceptance_programming_range'], 'ac');
        const range = source?.value,
          window = use.ac_acceptance_window_v;
        add(
          use.id + '.ac_acceptance_configuration',
          use.id,
          !window || !range || typeof range !== 'object' || !('min' in range)
            ? undefined
            : window.min <= window.max && window.min >= range.min && window.max <= range.max,
          'The installed AC acceptance window is selected inside the source-qualified programming span; the span is not the installed window.',
          source?.ids ?? facts(['ac_input_acceptance_programming_range'], 'ac').map((f) => f.id),
          { selected_window: window ?? null, programming_span: range ?? null },
        );
        add(
          use.id + '.input_voltage',
          use.id,
          window === undefined || use.input_voltage_v === undefined
            ? undefined
            : use.input_voltage_v >= window.min && use.input_voltage_v <= window.max,
          'Actual AC input must fit its explicit installed acceptance window. Source tolerances and qualifications remain independent.',
          source?.ids ?? [],
          { actual: use.input_voltage_v ?? null, selected_window: window ?? null },
        );
        return;
      }
      return bound(
        'input_voltage',
        ['input_voltage_range'],
        use.input_voltage_v,
        'within',
        fn.kind === 'inverter_charger' && !['inversion', 'inverting'].includes(use.mode ?? '')
          ? 'ac'
          : 'dc',
      );
    };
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
        use.rating_basis === 'peak'
          ? ['peak']
          : use.rating_basis === 'continuous'
            ? ['continuous']
            : ['continuous', 'operating'],
      );
    const current = (qs: string[]) => {
      if (qs.includes('output_current_range') && facts(['output_current_range']).length)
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
    const conditionalMode = !!fn.operating_modes?.length;
    const physicalModel = record.physical_connection_model;
    const commonReturnDesign =
      ['dc_converter', 'charge_controller'].includes(fn.kind) &&
      physicalModel?.terminals.some(
        (t) =>
          t.conductor === 'dc_common_return' &&
          physicalModel.groups.filter(
            (g) =>
              fn.interfaces.some((i) => i.port_id === g.port_id) &&
              g.terminal_ids.includes(t.point_id),
          ).length >= 2,
      );
    if (conditionalMode || commonReturnDesign || use.return_paths) {
      const eta = use.efficiency_assumption;
      const inputCurrent =
        use.output_power_w !== undefined &&
        use.input_voltage_v !== undefined &&
        use.input_voltage_v > 0 &&
        eta &&
        eta.fraction > 0 &&
        eta.fraction <= 1 &&
        eta.rationale.trim()
          ? use.output_power_w / eta.fraction / use.input_voltage_v
          : undefined;
      let returnTruth: boolean | undefined;
      if (
        commonReturnDesign ||
        use.return_paths ||
        fn.operating_modes?.find((m) => m.id === use.mode)?.requires_return_path
      ) {
        const witness = use.return_paths;
        const network = context.dc_returns;
        const source = evaluateDcReturn(
          network,
          witness?.source_circuit_id,
          instances,
          catalog,
          inputCurrent,
        );
        const receiver = evaluateDcReturn(
          network,
          witness?.receiver_circuit_id,
          instances,
          catalog,
          use.current_a,
        );
        const node = network?.nodes.find((n) => n.id === witness?.common_terminal_node_id);
        const terminal = record.physical_connection_model?.terminals.find(
          (t) => t.point_id === node?.terminal_id,
        );
        const circuits = [witness?.source_circuit_id, witness?.receiver_circuit_id].map((id) =>
          network?.circuits.find((c) => c.id === id),
        );
        const common =
          node?.instance_id === use.instance_id &&
          terminal?.conductor === 'dc_common_return' &&
          circuits.every((c) => c && (c.from === node.id || c.to === node.id)) &&
          circuits[0]?.id !== circuits[1]?.id &&
          (circuits[0]?.from === node.id ? circuits[0]?.to : circuits[0]?.from) !==
            (circuits[1]?.from === node.id ? circuits[1]?.to : circuits[1]?.from);
        const states = [source.status, receiver.status];
        returnTruth = states.includes('blocked')
          ? false
          : states.every((s) => s === 'satisfied') && common
            ? true
            : undefined;
        add(
          use.id + '.return_network',
          use.id,
          returnTruth,
          'Source and receiving loops must independently reach the same source-backed common terminal with current, integrity, voltage-drop and protection evidence.',
          [
            ...new Set([
              ...fn.source_fact_ids,
              ...source.fact_ids,
              ...receiver.fact_ids,
              ...(terminal?.source_fact_ids ?? []),
            ]),
          ],
          { source, receiver, common_terminal_resolved: common },
        );
      }
      for (const c of conditionalMode
        ? evaluateConditionalMode(
            draft,
            fn.operating_modes!,
            use.mode,
            use.direction,
            use.mode_state,
            {
              current_a: use.current_a,
              input_current_a: inputCurrent,
              input_voltage_v: use.input_voltage_v,
              output_voltage_v: use.output_voltage_v,
              duration_s: use.duration_s,
              return_path_satisfied: returnTruth,
            },
            (f) => functionalFactApplies(f, use, true, false, fn.kind),
          )
        : [])
        add(use.id + '.conditional_mode.' + c.id, use.id, c.truth, c.reason, c.fact_ids, c.inputs);
      if (conditionalMode)
        add(
          use.id + '.conditional_mode.output_point',
          use.id,
          use.current_a === undefined ||
            use.output_voltage_v === undefined ||
            use.output_power_w === undefined
            ? undefined
            : Math.abs(use.current_a * use.output_voltage_v - use.output_power_w) <=
                Number.EPSILON * Math.max(1, Math.abs(use.output_power_w)),
          'Directional mode current, voltage and real power must be one simultaneous output point.',
          fn.source_fact_ids,
        );
      // Exact configured-mode predicates do not erase a separate published
      // continuous capacity for that same mode. Each receives its own verdict
      // at this operating point. No joint derating curve is inferred.
      if (
        context.rating_applicability &&
        fn.operating_modes?.some(
          (mode) => mode.id === use.mode && mode.direction === use.direction,
        ) &&
        facts(['output_power']).some(
          (fact) =>
            (fact.basis === 'continuous' || fact.basis === 'operating') &&
            functionalRatingMode(fact, use, fn.kind) === true,
        )
      )
        power();
    }
    if (fn.kind === 'dc_converter' && !conditionalMode) {
      if (context.operating_point) {
        const fields = [use.output_power_w, use.output_voltage_v, use.current_a];
        const expected =
          use.output_voltage_v !== undefined && use.current_a !== undefined
            ? use.output_voltage_v * use.current_a
            : undefined;
        const consistent =
          expected === undefined || use.output_power_w === undefined
            ? undefined
            : Math.abs(expected - use.output_power_w) <=
              Number.EPSILON * Math.max(1, Math.abs(expected), Math.abs(use.output_power_w));
        // One binary64 relative rounding unit permits the two equivalent input
        // representations P and V*I; it is numerical encoding, not a rating margin.
        add(
          use.id + '.output_point_consistency',
          use.id,
          consistent,
          'Explicit simultaneous output W, V and A must describe the same operating point',
          fn.source_fact_ids,
          { requested: fields.map((f) => f ?? null), voltage_times_current_w: expected ?? null },
        );
      }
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
          let base = continuous([...quantities]);
          let values = base.map((f) => f.normalized.value).filter(numeric);
          if (
            name === 'current' &&
            !values.length &&
            use.output_voltage_v !== undefined &&
            use.output_voltage_v > 0
          ) {
            base = continuous(['output_power']);
            values = base
              .map((f) => f.normalized.value)
              .filter(numeric)
              .map((p) => p / use.output_voltage_v!);
            if (values.length && new Set(values).size === 1)
              calculation(
                use.id + '.continuous_current_from_power',
                'Icontinuous_supported = Pcontinuous_qualified / Voutput_actual',
                { power_w: base[0]!.normalized.value as number, voltage_v: use.output_voltage_v },
                values[0]!,
                'A',
                base.map((f) => f.id),
                [
                  'Derived supported operating current; not an independent absolute manufacturer current ceiling',
                ],
              );
          }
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
      const declaredForward = fn.interfaces.some(
        (i) =>
          i.role === 'input' &&
          record.power_paths?.some(
            (p) =>
              p.from_port === i.port_id &&
              fn.interfaces.some((o) => o.role === 'output' && o.port_id === p.to_port) &&
              record.capabilities?.some(
                (c) => c.id === p.capability_id && c.type === 'dc_to_dc_conversion',
              ),
          ),
      );
      add(
        use.id + '.direction',
        use.id,
        use.direction === 'reverse'
          ? forwardOnly
            ? false
            : undefined
          : use.direction === 'forward'
            ? direction || declaredForward
              ? true
              : undefined
            : undefined,
        'Reverse NO requires explicit unidirectional/prohibited-flow source meaning; a forward input/output label alone leaves reverse capability unknown',
        direction?.ids ?? (declaredForward ? fn.source_fact_ids : []),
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
    const controllerLoad = fn.kind === 'charge_controller' && use.mode === 'load_output';
    const takesDcConversionInput =
      fn.kind === 'dc_converter' ||
      (fn.kind === 'charge_controller' && !controllerLoad) ||
      (['inverter', 'inverter_charger'].includes(fn.kind) &&
        normalizedMode(use.mode ?? '') === 'inversion');
    const loadedDcDemand = takesDcConversionInput && (use.output_power_w ?? 0) > 0;
    let modeledDcInputCurrent: number | undefined;
    // Delivered watts establish a loss budget. Input voltage is a premise
    // only for the later current calculation. Preserve older passports that
    // gated both formulas on a positive voltage.
    const inputVoltage = use.input_voltage_v;
    if (
      takesDcConversionInput &&
      use.output_power_w !== undefined &&
      use.output_power_w > 0 &&
      (context.decision_basis === separatePowerDecisionBasis ||
        context.decision_basis === referencePowerDecisionBasis ||
        (inputVoltage !== undefined && inputVoltage > 0))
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
        if (inputVoltage !== undefined && inputVoltage > 0)
          modeledDcInputCurrent = calculation(
            use.id + '.input_current',
            'Iin = Pin / Vin',
            { Pin: inputPower, Vin: inputVoltage },
            inputPower / inputVoltage,
            'A',
            [],
            [e.rationale],
          );
      } else
        add(
          use.id + '.efficiency',
          use.id,
          undefined,
          'Qualified efficiency assumption or applicable measured efficiency required; peak/typical efficiency is not a guaranteed budget',
        );
    }
    if (
      takesDcConversionInput &&
      !conditionalMode &&
      (use.required_rating_checks?.includes('maximum_dc_input_current') ||
        (context.decision_basis
          ? loadedDcDemand &&
            facts(['input_current_max'], 'dc').some((fact) =>
              functionalModeApplies(fact, use, fn.kind),
            )
          : modeledDcInputCurrent !== undefined && facts(['input_current_max'], 'dc').length))
    )
      bound(
        'dc_input_current',
        ['input_current_max'],
        modeledDcInputCurrent,
        'max',
        'dc',
        undefined,
        !context.decision_basis
          ? undefined
          : !loadedDcDemand
            ? 'Declare the positive delivered power for the required loaded DC input-current comparison.'
            : !use.input_voltage_v || use.input_voltage_v <= 0
              ? 'Declare the positive DC input voltage for the loaded DC input-current comparison.'
              : 'Declare a supported loaded-efficiency premise to calculate DC input current. Ambient applicability is independent.',
      );
    // Preserve the original terminal-bound contract on historical assertions.
    // A reviewed electrical scope can instead bind one intrinsic interface.
    // A generic port by itself and an optional load never satisfy this gate.
    // Select alternatives only after checking applicability at this use point.
    const interfaceRating = (
      role: 'input' | 'battery' | 'load',
      rows: SourceGroundedFact[],
      operation: boolean,
      sourceMode: (fact: SourceGroundedFact) => boolean,
    ) => {
      const group = ratedTerminalGroup(draft, fn.kind, role);
      const port = fn.interfaces.find((i) => i.role === role);
      const matches = fn.interfaces.filter((i) => i.role === role);
      const binding =
        port &&
        matches.length === 1 &&
        port.domain === 'dc' &&
        record.ports?.some(
          (p) =>
            p.id === port.port_id && p.domain === port.domain && p.direction === port.direction,
        );
      const physical =
        group &&
        port?.physical_terminal_status === 'source_grouped' &&
        port.physical_terminal_group_id === group.id &&
        group.source_fact_ids.every((id) => port.source_fact_ids.includes(id));
      const electrical =
        role !== 'load' &&
        rows.length > 0 &&
        rows.every(
          (row) =>
            row.scope?.electrical_interface === fn.kind + '.' + role &&
            electricalRatingRole(row.quantity, row.direction, row.electrical_domain) ===
              row.scope.electrical_interface &&
            row.direction === port?.direction &&
            !row.engineering_use &&
            row.scope.use === 'declared',
        );
      const boundPort = binding && (physical || electrical);
      const active =
        operation &&
        use.direction !== 'reverse' &&
        !conditionalMode &&
        (!use.power_path_id ||
          (role !== 'load' &&
            record.power_paths?.some(
              (p) =>
                p.id === use.power_path_id &&
                (fn.kind === 'charge_controller' ? p.to_port : p.from_port) === port?.port_id,
            ) &&
            functionalUsesForPath([use], record, use.power_path_id).length === 1));
      const candidates = rows.filter(
        (f) =>
          sourceMode(f) &&
          !f.conditions.some(
            (c) => functionalCondition(f, c, use, false).status === 'outside_scope',
          ),
      );
      const missing = [
        ...new Set(
          candidates.flatMap((f) =>
            f.conditions
              .filter((c) =>
                c.key === 'battery_voltage_v'
                  ? use.battery_nominal_voltage_v === undefined
                  : functionalCondition(f, c, use, false).status === 'unconfirmed',
              )
              .map((c) => c.key),
          ),
        ),
      ].sort();
      const first = candidates[0]?.normalized.value;
      const consistent = candidates.every(
        (f) => f.disposition === 'typed_consumer' && qualified(f) && f.normalized.value === first,
      );
      const limit =
        boundPort && active && !missing.length && consistent && numeric(first) ? first : undefined;
      const selected = limit === undefined ? [] : candidates.map((f) => f.id);
      const observed = selected.length ? selected : rows.map((f) => f.id);
      return {
        limit,
        selected,
        active,
        candidates,
        missing,
        boundPort,
        port_id: boundPort ? port?.port_id : null,
        ids: [...new Set([...fn.source_fact_ids, ...(group?.source_fact_ids ?? []), ...observed])],
      };
    };
    // The directional DC column and the nominal-side declaration are two
    // independently reviewable source statements. Neither an actual voltage
    // nor the opposite side's class can fill a missing project class. The
    // result intentionally supplies no voltage range, pinout or power path.
    if (fn.kind === 'charge_controller' || fn.kind === 'dc_converter') {
      for (const side of ['input', 'output'] as const) {
        const demand = use.conditions.find((c) => c.key === 'nominal_dc_' + side + '_v');
        if (!demand) continue;
        const nominal = facts([side + '_voltage_nominal'], 'dc');
        const direction = facts(['dc_' + side + '_class_witness'], 'dc');
        const sources = [...nominal, ...direction];
        const point =
          demand.unit === 'V' && numeric(demand.value) && demand.value > 0
            ? demand.value
            : undefined;
        const reference = nominal[0]?.normalized.value;
        const paired =
          nominal.length === 1 &&
          direction.length === 1 &&
          nominal[0]!.locator !== direction[0]!.locator &&
          nominal[0]!.source_id === direction[0]!.source_id &&
          sources.every(
            (f) =>
              f.mode === 'all' &&
              f.direction === side &&
              f.disposition === 'typed_consumer' &&
              f.normalized.value === reference &&
              qualified(f),
          );
        const compatibleMode =
          use.direction !== 'reverse' &&
          !conditionalMode &&
          (fn.kind === 'charge_controller'
            ? ['charging', 'charge', 'vehicle_charging'].includes(use.mode ?? '')
            : normalizedMode(use.mode ?? '') === 'conversion');
        const source = paired && numeric(reference) && reference > 0 ? reference : undefined;
        add(
          use.id + '.' + side + '_dc_class',
          use.id,
          point === undefined || !compatibleMode || source === undefined
            ? undefined
            : point === source,
          !compatibleMode
            ? 'Declare the applicable forward charging or conversion mode.'
            : point === undefined
              ? 'Declare a positive nominal DC ' + side + ' class in V.'
              : !nominal.length || !direction.length
                ? 'Both the nominal ' +
                  side +
                  ' and the independent directional DC column are required.'
                : source === undefined
                  ? 'The same-edition nominal and directional DC evidence must agree for this side.'
                  : 'Compare only the nominal DC ' +
                    side +
                    ' class. Operating voltage and physical terminations remain separate.',
          [...fn.source_fact_ids, ...sources.map((f) => f.id)],
          { nominal_dc_v: point ?? null, published_class_v: source ?? null, side },
          !compatibleMode || point === undefined
            ? 'MISSING_INSTALLED_INPUT'
            : !nominal.length || !direction.length
              ? 'SOURCE_NOT_ESTABLISHED'
              : source === undefined
                ? 'QUALIFICATION_OR_NORMALIZATION_FAILURE'
                : undefined,
        );
      }
    }
    // Nameplate comparisons concern just the named output. They cannot grant
    // continuous duty, prove actual regulation or impose a PV array limit.
    // Retain requested checks even when the source, class or interface is lost.
    if (fn.kind === 'charge_controller') {
      for (const [name, quantity, role, actual] of [
        ['rated_charging_power', 'charge_power_limit', 'battery', use.output_power_w],
        ['rated_charging_current', 'rated_charge_current', 'battery', use.current_a],
        ['rated_discharge_current', 'rated_discharge_current', 'load', use.current_a],
      ] as const) {
        const rows = facts([quantity]);
        const peakOnly =
          use.rating_basis === 'peak' || declaredFunctionalRatingDuty(use) === 'peak';
        const operation =
          !peakOnly &&
          (role === 'load'
            ? controllerLoad
            : ['charging', 'charge', 'solar_charging'].includes(use.mode ?? ''));
        if (
          !use.required_rating_checks?.includes(name) &&
          (!operation || !rows.length || actual === undefined)
        )
          continue;
        const {
          limit: published,
          selected: eligible,
          active,
          candidates,
          missing,
          boundPort,
          port_id,
          ids,
        } = interfaceRating(
          role,
          rows,
          operation,
          (f) => f.mode === use.mode || (f.mode === 'charging' && role === 'battery'),
        );
        const suspended =
          record.evidence_reconciliation?.holds.filter(
            (h) =>
              (h.withheld_quantity === quantity || candidates.some((f) => f.id === h.fact_id)) &&
              (h.nominal_v === undefined ||
                use.battery_nominal_voltage_v === undefined ||
                h.nominal_v === use.battery_nominal_voltage_v) &&
              (!h.solar_only || use.mode === 'solar_charging') &&
              // A generic charging request cannot rule out a mode-specific
              // restriction. Only typed operating inputs can prove separation.
              (!h.scope ||
                covers(h.scope, {
                  battery_voltage_v: use.battery_nominal_voltage_v,
                  altitude_m: use.altitude_m,
                  duration_s: use.duration_s,
                  ambient_temperature_c:
                    use.temperature_point === 'ambient' ? use.temperature_c : undefined,
                  mode: use.mode === 'charging' || use.mode === 'charge' ? undefined : use.mode,
                  duty:
                    use.rating_basis === 'peak' || use.rating_basis === 'continuous'
                      ? use.rating_basis
                      : undefined,
                  hardware_revision: draft.product.hardware_revision,
                  part: draft.product.manufacturer_part_number,
                }) !== 'outside'),
          ) ?? [];
        const limit = suspended.length ? undefined : published;
        const selected = suspended.length ? [] : eligible;
        const rating = role === 'load' ? 'load output' : 'battery charging output';
        const failure: [FunctionalEngineeringCheck['cause'], string] | undefined = suspended.length
          ? [
              'QUALIFICATION_OR_NORMALIZATION_FAILURE',
              'Current publication evidence withholds ' +
                quantity +
                ' (' +
                suspended.flatMap((h) => h.reasons).join(', ') +
                '). Reconcile the original sources before using this rating.',
            ]
          : !rows.length
            ? ['SOURCE_NOT_ESTABLISHED', 'No source rating for ' + quantity + '.']
            : !boundPort
              ? [
                  'FUNCTION_OR_PORT_CONTRACT_GAP',
                  'Identify the distinct DC ' + rating + ' with a reviewed interface role.',
                ]
              : !active
                ? [
                    'MISSING_INSTALLED_INPUT',
                    peakOnly
                      ? 'A rated output alone does not establish a peak limit.'
                      : 'Declare the forward ' + rating + ' operation on its own interface.',
                  ]
                : !candidates.length
                  ? [
                      'QUALIFICATION_OR_NORMALIZATION_FAILURE',
                      'No applicable ' +
                        quantity +
                        ' at the declared mode, nominal battery class and source conditions.',
                    ]
                  : missing.length
                    ? [
                        'MISSING_INSTALLED_INPUT',
                        'Confirm the published ' +
                          quantity +
                          ' conditions for ' +
                          missing.join(', ') +
                          '.',
                      ]
                    : limit === undefined
                      ? [
                          'QUALIFICATION_OR_NORMALIZATION_FAILURE',
                          'Resolve conflicting or unqualified ' +
                            quantity +
                            ' for the exact ' +
                            rating +
                            '.',
                        ]
                      : actual === undefined
                        ? [
                            'MISSING_INSTALLED_INPUT',
                            'Declare the requested ' +
                              rating +
                              ' ' +
                              (quantity === 'charge_power_limit' ? 'power in W.' : 'current in A.'),
                          ]
                        : undefined;
        add(
          use.id + '.' + name,
          use.id,
          actual === undefined || limit === undefined ? undefined : actual <= limit,
          failure?.[1] ??
            'Compare requested ' +
              rating +
              ' against the applicable published rating only. Continuous duty and regulation remain independent.',
          ids,
          {
            actual: actual ?? null,
            source: limit ?? null,
            comparison: 'max',
            basis: 'rated',
            port_id,
            ...(role === 'battery'
              ? { battery_nominal_voltage_v: use.battery_nominal_voltage_v ?? null }
              : {}),
          },
          failure?.[0],
        );
        if (context.rating_applicability)
          checks.at(-1)!.rating_applicability = functionalRatingTrace(
            rows,
            selected,
            use,
            fn.kind,
            actual,
            'max',
            qualified,
          );
      }
      if (controllerLoad)
        add(
          use.id + '.load_delivery',
          use.id,
          undefined,
          'A dedicated load terminal rating does not establish the internal supply path, load voltage or available continuous duty.',
          fn.interfaces.find((i) => i.role === 'load')?.source_fact_ids ?? [],
          undefined,
          'FUNCTION_OR_PORT_CONTRACT_GAP',
        );
    }
    if (fn.kind === 'charge_controller' && !conditionalMode && !controllerLoad) {
      inputV();
      const outputEnvelope = outputV();
      // A controller's allowed battery-terminal voltage is independently
      // useful. It does not prove which regulated charge profile is available.
      if (
        use.required_rating_checks?.includes('battery_terminal_voltage') ||
        (draft.assertion_basis && facts(['battery_operating_voltage_range'], 'dc').length)
      )
        bound(
          'battery_terminal_voltage',
          ['battery_operating_voltage_range'],
          use.output_voltage_v,
          'within',
          'dc',
        );
      current(['charge_current']);
      if (draft.assertion_basis && facts(['output_current_max'], 'dc').length)
        bound('maximum_output_current', ['output_current_max'], use.current_a, 'max', 'dc');
      // This is the range of allowed configuration values. A setpoint does
      // not establish available output current, thermal capacity or battery
      // acceptance, which retain their own checks.
      // Opt in via the materialized property binding. Prior snapshots can
      // retain the source wording without acquiring a new replay obligation.
      if (
        profile.property_bindings?.some(
          (b) => b.property_id === 'charger.configurable_current_range_a',
        )
      )
        bound(
          'charge_current_setpoint',
          ['current_setting_range'],
          use.charger_settings?.max_current_a,
          'within',
        );
      const chargeRating = value(['charge_current']);
      const supportedWatts =
        chargeRating &&
        numeric(chargeRating.value) &&
        use.output_voltage_v !== undefined &&
        (!draft.assertion_basis || within(use.output_voltage_v, outputEnvelope?.value) === true)
          ? calculation(
              use.id + '.regulated_power_limit',
              'Pregulated_supported = source_charge_current * actual_output_voltage',
              { charge_current_a: chargeRating.value, output_voltage_v: use.output_voltage_v },
              chargeRating.value * use.output_voltage_v,
              'W',
              chargeRating.ids,
              [
                'Derived at this exact regulated output point; does not replace PV input power, clipping policy or independent absolute limits',
              ],
            )
          : undefined;
      add(
        use.id + '.real_power',
        use.id,
        use.output_power_w === undefined || supportedWatts === undefined
          ? undefined
          : use.output_power_w <= supportedWatts,
        'Regulated output power must fit source-qualified charge current at the actual output voltage; array input power remains separately mandatory',
        chargeRating?.ids ?? [],
        { actual_power_w: use.output_power_w ?? null, supported_power_w: supportedWatts ?? null },
      );
      // A drive-point calculation cannot outrank an independently applicable
      // controller limit. Equally, passing a nameplate comparison never creates
      // a missing continuous rating or a regulated power guarantee.
      for (const [decision, rating] of [
        ['current', 'rated_charging_current'],
        ['real_power', 'rated_charging_power'],
      ]) {
        const delivery = checks.find((c) => c.id === use.id + '.' + decision);
        const ceiling = checks.find((c) => c.id === use.id + '.' + rating);
        if (delivery?.truth !== 'YES' || !ceiling || ceiling.truth === 'YES') continue;
        delivery.truth = ceiling.truth;
        delivery.cause = ceiling.cause;
        delivery.reason =
          'The independent limit ' + ceiling.id + ' governs this demand. ' + ceiling.reason;
        delivery.fact_ids = [...new Set([...delivery.fact_ids, ...ceiling.fact_ids])];
        delivery.authority!.source_fact_ids = [...delivery.fact_ids].sort();
      }
      const input = ratedSolarInput(draft, fn);
      if (use.array_open_circuit_v !== undefined) {
        const solarPath =
          !use.power_path_id ||
          record.power_paths?.some(
            (p) =>
              p.id === use.power_path_id &&
              fn.interfaces.some((i) => i.port_id === p.from_port && i.role === 'input'),
          );
        if (input?.bound && solarPath && !controllerLoad && use.direction !== 'reverse')
          bound('open_circuit_voltage', ['max_input_voc'], use.array_open_circuit_v, 'max', 'dc', [
            'absolute',
          ]);
        else
          add(
            use.id + '.open_circuit_voltage',
            use.id,
            undefined,
            'Identify the active solar input for the open-circuit test.',
            [],
            undefined,
            'FUNCTION_OR_PORT_CONTRACT_GAP',
          );
      }
      // Source-only restrictions must be read before sourceForFunction
      // excludes them from all numeric comparisons.
      const restrictions = profile.source_specification.facts.filter(
        (f) =>
          f.quantity === 'charge_operating_restrictions' &&
          f.scope?.restrictions.length &&
          f.conditions.every((c) => !isFunctionScope(c) || c.value === fn.kind),
      );
      // A declared loaded-envelope request survives withdrawal of the
      // conflicting table. A nameplate-only request creates no such duty.
      if (
        !controllerLoad &&
        (restrictions.length || use.required_rating_checks?.includes('charge_operating_envelope'))
      )
        add(
          use.id + '.operating_envelope',
          use.id,
          undefined,
          restrictions.length
            ? 'Resolve the conflicting thermal endpoints and derating conditions separately from the nameplate.'
            : 'Provide a qualified charge derating envelope for this operating point. A nameplate or start threshold cannot supply it.',
          restrictions.map((r) => r.id),
          undefined,
          restrictions.length ? 'QUALIFICATION_OR_NORMALIZATION_FAILURE' : 'SOURCE_NOT_ESTABLISHED',
        );
      if (
        input ||
        draft.facts.some((f) => ['max_input_voc', 'nominal_pv_power'].includes(f.quantity))
      )
        add(
          use.id + '.pv_array',
          use.id,
          (!input || input.bound) && context.arrays?.some((a) => a.controller_use_id === use.id)
            ? true
            : undefined,
          input && !input.bound
            ? 'The ' +
                (input.tracking ? 'MPPT' : 'solar charging') +
                ' role needs its explicit PV input terminal before a physical array can be bound.'
            : 'Solar source requires explicit physical array, tracker grouping and regulated battery output',
          input?.ids,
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
      !controllerLoad &&
      ['dc_converter', 'charge_controller', 'inverter_charger'].includes(fn.kind)
    ) {
      if (use.baseline_input_power_w === undefined) {
        add(
          use.id + '.idle_input_budget',
          use.id,
          undefined,
          'Zero delivered output does not establish zero input consumption; effective loaded efficiency cannot supply an unsupported idle/off power budget',
        );
      } else {
        if (
          fn.kind !== 'inverter_charger' &&
          use.input_voltage_v !== undefined &&
          use.input_voltage_v > 0 &&
          facts(['input_current_max'], 'dc').length
        )
          bound(
            'dc_input_current',
            ['input_current_max'],
            use.baseline_input_power_w / use.input_voltage_v,
            'max',
            'dc',
          );
        const idle = select(['self_consumption', 'self_consumption_less_than']).filter((f) =>
          ['operating', 'continuous', 'absolute'].includes(f.basis),
        );
        const watts = idle.map((f) =>
          f.normalized.unit === 'W' && typeof f.normalized.value === 'number'
            ? f.normalized.value
            : f.normalized.unit === 'mA' &&
                typeof f.normalized.value === 'number' &&
                use.input_voltage_v !== undefined
              ? (f.normalized.value * use.input_voltage_v) / 1000
              : undefined,
        );
        const limit =
          watts.length && watts.every((w) => w !== undefined) && new Set(watts).size === 1
            ? watts[0]
            : undefined;
        // 1000mA=1A is unit conversion, not a loss allowance. A typical-only
        // observation cannot establish a guaranteed idle/off input budget.
        add(
          use.id + '.idle_input_budget',
          use.id,
          limit === undefined ? undefined : use.baseline_input_power_w >= limit,
          'An explicit baseline allocation must cover the source-qualified idle/off draw at this exact mode/input voltage',
          idle.map((f) => f.id),
          { declared_baseline_w: use.baseline_input_power_w, source_idle_w: limit ?? null },
        );
      }
    }
    if (
      context.operating_point &&
      ((fn.kind === 'charge_controller' && !controllerLoad) ||
        (fn.kind === 'inverter_charger' && use.mode === 'charging'))
    ) {
      for (const [axis, actual, maximum] of [
        ['voltage', use.output_voltage_v, use.charger_settings?.max_voltage_v],
        ['current', use.current_a, use.charger_settings?.max_current_a],
      ] as const)
        add(
          use.id + '.programmed_' + axis,
          use.id,
          actual === undefined || maximum === undefined ? undefined : actual <= maximum,
          'The declared operating point must respect its programmed charger ceiling; settings do not replace published ratings',
          fn.source_fact_ids,
          { actual: actual ?? null, programmed_maximum: maximum ?? null },
        );
    }
    if (fn.kind === 'battery') {
      if (
        context.operating_point &&
        context.battery_point_basis === 'active-battery-point.v1' &&
        (use.input_voltage_v === undefined || use.output_voltage_v === undefined)
      ) {
        const point = activeBatteryPoint(fn, use);
        add(
          use.id + '.terminal_point',
          use.id,
          point.supported,
          'A single native unit with one bidirectional DC interface uses the declared discharge output or charge input voltage. Supply a consistent mode, direction and active voltage. Nominal class and charge settings are separate.',
          point.evidence,
          point.inputs,
        );
      } else if (context.operating_point)
        add(
          use.id + '.terminal_point',
          use.id,
          use.input_voltage_v === undefined || use.output_voltage_v === undefined
            ? undefined
            : use.input_voltage_v === use.output_voltage_v,
          'One bidirectional battery terminal has one instantaneous bus voltage; charging setpoint, energy nominal voltage and system class are separate quantities',
          fn.source_fact_ids,
        );
      bound(
        'voltage',
        ['operating_voltage_range'],
        use.output_voltage_v ?? use.input_voltage_v,
        'within',
        'dc',
      );
      // Proposed uses can explicitly withhold a disputed direction. Preserve
      // legacy omitted-mode replay, and keep non-directional predicates alive.
      const unknownFlow = use.mode === 'unknown' && use.direction === undefined;
      if (unknownFlow)
        add(
          use.id + '.current',
          use.id,
          undefined,
          'Specify one consistent battery charge or discharge direction before choosing a current limit.',
        );
      else if (
        context.duty_binding === 'functional-rating-duty.v2' &&
        use.direction === 'reverse' &&
        use.rating_basis === 'continuous'
      ) {
        // An absolute charge limit still rejects excess demand. A positive
        // continuous-duty result needs a separate rating in the same mode.
        if (facts(['charge_current'], 'dc').some((fact) => fact.basis === 'absolute'))
          bound('charge_current_ceiling', ['charge_current'], use.current_a, 'max', 'dc', [
            'absolute',
          ]);
        bound('current', ['charge_current'], use.current_a, 'max', 'dc', ['continuous']);
      } else current(use.direction === 'reverse' ? ['charge_current'] : ['discharge_current']);
      if (use.rating_basis === 'peak' && use.duration_s === undefined)
        add(
          use.id + '.peak_duration',
          use.id,
          undefined,
          'Peak loading requires explicit duration and source repetition/recovery context',
        );
      const operation = unknownFlow
        ? undefined
        : use.direction === 'reverse'
          ? 'charge'
          : 'discharge';
      if (!operation)
        add(
          use.id + '.temperature',
          use.id,
          undefined,
          'Choose a battery operating direction before selecting the thermal envelope.',
        );
      else
        bound(
          'temperature',
          operation === 'charge'
            ? ['battery_cell_charge_range', 'charge_temperature_range_with_heating']
            : ['battery_discharge_range', 'discharge_temperature_range'],
          use.temperature_c,
          'within',
        );
      const ranges = !operation
        ? []
        : facts(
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
      if (operation && facts(['bms_temperature_' + operation + '_cutoff']).length)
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
      const protection = evaluateCircuitRatingWitness(
        use.circuit_protection,
        !operation
          ? undefined
          : operation === 'charge'
            ? use.input_voltage_v
            : use.output_voltage_v,
        use.current_a,
        instances,
        catalog,
      );
      add(
        use.id + '.bms_installation',
        use.id,
        protection.supported === false
          ? false
          : !operation || !use.bms_state || protection.supported === undefined
            ? undefined
            : operation === 'charge'
              ? use.bms_state.charge_enabled
              : use.bms_state.discharge_enabled,
        'Explicit BMS permission and bounded external conductor/protective-device coordination; temperature, recovery and heater checks remain independently mandatory',
        protection.fact_ids,
        protection.inputs,
      );
      if (use.bms_state && use.current_a !== undefined && use.current_a > 0)
        add(
          use.id + '.bms_enabled',
          use.id,
          !operation
            ? undefined
            : operation === 'charge'
              ? use.bms_state.charge_enabled
              : use.bms_state.discharge_enabled,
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
      const tested = batteryTestedCapacity(draft, use, profile.property_bindings);
      if (tested)
        add(
          use.id + '.tested_capacity',
          use.id,
          tested.truth,
          tested.reason,
          tested.ids,
          tested.input,
          tested.cause,
        );
      // This opt-in diagnostic reads the ordinary authored source profile. Its
      // explicit test point owns neither the installed operating temperature
      // nor a usable SOC interval. Published Ah/Wh stay off the scalar fields.
      const reference = referenceBatteryNameplate(draft, use);
      if (reference) {
        add(
          use.id + '.nameplate_reference',
          use.id,
          reference.nameplate ? true : undefined,
          'Nameplate arithmetic requires a common published temperature and discharge-rate reference and an explicit matching test point',
          reference.ids,
          reference.input,
        );
        if (reference.nameplate)
          calculation(
            use.id + '.reference_nameplate_energy',
            'Whunit = published Wh at the nameplate reference',
            {
              Vunit: reference.nameplate.nominalVoltageV,
              Ahunit: reference.nameplate.nominalCapacityAh,
              Whunit: reference.nameplate.nominalEnergyWh,
            },
            reference.nameplate.nominalEnergyWh,
            'Wh',
            reference.ids,
            [
              'Reference nameplate only. Usable energy and installed duty require separate evidence.',
            ],
          );
      }
    }
    if (fn.kind === 'load') {
      inputV();
      // Only the explicit project budget requests this ID. The published
      // draw applies at its own speed and voltage, never as branch ampacity,
      // continuous capability or a basis for interpolating another speed.
      const budgets = use.conditions.filter((c) => c.key === 'load_draw_budget_a');
      if (budgets.length) {
        const budget =
          budgets.length === 1 &&
          budgets[0]!.unit === 'A' &&
          numeric(budgets[0]!.value) &&
          budgets[0]!.value >= 0
            ? budgets[0]!.value
            : undefined;
        const speeds = use.conditions.filter((c) => c.key === 'speed');
        const speed =
          speeds.length === 1 && speeds[0]!.unit === 'text' && typeof speeds[0]!.value === 'string'
            ? speeds[0]!.value
            : undefined;
        const rows = facts(['dc_load_draw'], 'dc');
        const selected = select(['dc_load_draw'], 'dc', ['measurement']).filter(
          (f) =>
            f.disposition === 'typed_consumer' &&
            f.conditions.every((c) => functionalCondition(f, c, use, false).status === 'covered'),
        );
        const current = selected[0]?.normalized.value;
        const ready =
          (!use.mode || use.mode === 'load_consumption') &&
          budget !== undefined &&
          speed &&
          use.input_voltage_v !== undefined &&
          !use.conditions.some(
            (c) =>
              c.key === 'input_voltage_v' && (c.value !== use.input_voltage_v || c.unit !== 'V'),
          ) &&
          use.direction !== 'reverse' &&
          numeric(current) &&
          selected.every((f) => f.normalized.value === current);
        add(
          use.id + '.load_draw_budget',
          use.id,
          ready ? current <= budget : undefined,
          !rows.length
            ? 'Missing source draw for this load.'
            : !ready
              ? 'Supply an unambiguous speed, input voltage, budget and matching source measurement.'
              : 'Compare the published draw at this speed and voltage with the available DC budget.',
          (ready ? selected : rows).map((f) => f.id),
          {
            budget_a: budget ?? null,
            speed: speed ?? null,
            input_voltage_v: use.input_voltage_v ?? null,
            draw_a: ready ? current : null,
          },
        );
      }
      if (use.input_voltage_v !== undefined && facts(['nominal_voltage'], 'dc').length)
        bound('nominal_supply_class', ['nominal_voltage'], use.input_voltage_v, 'within', 'dc');
      if (use.current_a !== undefined && facts(['input_current_max'], 'dc').length)
        bound('load_input_current', ['input_current_max'], use.current_a, 'max', 'dc');
    }
    if (draft.assertion_basis && (use.mode === 'standby' || use.mode === 'no_load')) {
      const quantity = use.mode + '_current_less_than';
      const limit = value([quantity], 'dc');
      const voltage = use.input_voltage_v;
      const watts = use.baseline_input_power_w;
      const actual =
        voltage && voltage > 0 && watts !== undefined ? (watts / voltage) * 1000 : undefined;
      if (facts([quantity], 'dc').length)
        add(
          use.id + '.' + use.mode + '_input_current',
          use.id,
          actual === undefined || !numeric(limit?.value) ? undefined : actual < limit.value,
          'Compared the independently declared DC input budget with the published strict limit for this exact device state.',
          limit?.ids ?? [],
          { actual_ma: actual ?? null, source_limit_ma: limit?.value ?? null },
        );
    }
    // Preserve explicit input obligations before any unsupported inverter
    // mode ends this use. A missing or wrong mode cannot erase a required ID.
    const supplyPowerUpper = (
      suffix: string,
      voltage: number,
      milliamps: number,
      ids: string[],
    ) => {
      const amount = calculation(
        use.id + '.' + suffix,
        'Psupply < Vin * Ibound_mA / 1000',
        { Vin: voltage, Ibound_mA: milliamps },
        (voltage * milliamps) / 1000,
        'W',
        ids,
        ['1000mA =1A; strict upper bound is not exact idle/off energy or zero'],
      );
      calculations[calculations.length - 1]!.relation = 'less_than';
      return amount;
    };
    const inverting =
      (fn.kind === 'inverter' || fn.kind === 'inverter_charger') &&
      normalizedMode(use.mode ?? '') === 'inversion';
    const available = use.conditions.find((c) => c.key === 'available_dc_input_current_a');
    const budget =
      available?.unit === 'A' && numeric(available.value) && available.value >= 0
        ? available.value
        : undefined;
    const supplyV =
      use.input_voltage_v !== undefined && use.input_voltage_v > 0
        ? use.input_voltage_v
        : undefined;
    const continuousDuty =
      (use.rating_basis ?? declaredFunctionalRatingDuty(use)) === 'continuous' &&
      use.conditions.every(
        (c) => c.key !== 'duty' || (c.unit === 'text' && c.value === 'continuous'),
      );
    // Actual zero delivered power is required for this measurement. A free
    // condition cannot contradict it, or synthesize an unreported output.
    const noLoadPoint =
      use.output_power_w === 0 &&
      (use.apparent_power_va === undefined || use.apparent_power_va === 0) &&
      (use.current_a === undefined || use.current_a === 0) &&
      use.conditions.every((c) => c.key !== 'output_power_w' || (c.unit === 'W' && c.value === 0));
    for (const [name, quantity, operation, requested] of [
      ['continuous_dc_draw', 'continuous_dc_draw', inverting, inverting && !!available],
      [
        'no_load_bound',
        'no_load_current_less_than',
        inverting,
        inverting && use.output_power_w === 0,
      ],
      [
        'supply_ceiling',
        'supply_voltage_ceiling',
        fn.kind === 'distribution',
        fn.kind === 'distribution' && use.input_voltage_v !== undefined,
      ],
    ] as const) {
      const idle = name === 'no_load_bound';
      const draw = name === 'continuous_dc_draw';
      const rows = facts([quantity]).filter((f) => !idle || isInverterNoLoadMeasurement(f));
      if (!use.required_rating_checks?.includes(name) && (!requested || !rows.length)) continue;
      const { limit, selected, active, missing, boundPort, port_id, ids } = interfaceRating(
        fn.kind === 'inverter_charger' ? 'battery' : 'input',
        rows,
        operation,
        (f) => f.mode === (name === 'supply_ceiling' ? 'all' : 'inversion'),
      );
      let failure: [FunctionalEngineeringCheck['cause'], string] | undefined;
      if (!rows.length)
        failure = ['SOURCE_NOT_ESTABLISHED', 'No source rating for ' + quantity + '.'];
      else if (!boundPort)
        failure = [
          'FUNCTION_OR_PORT_CONTRACT_GAP',
          'Confirm the DC input interface for ' + quantity + '.',
        ];
      else if (!active)
        failure = [
          'FUNCTION_OR_PORT_CONTRACT_GAP',
          'The requested DC input comparison needs its exact function, path and mode.',
        ];
      else if (draw && (!continuousDuty || budget === undefined))
        failure = [
          'MISSING_INSTALLED_INPUT',
          'Declare continuous inversion duty and available_dc_input_current_a in A.',
        ];
      else if (!draw && supplyV === undefined)
        failure = ['MISSING_INSTALLED_INPUT', 'Declare a positive DC input voltage.'];
      else if (idle && !noLoadPoint)
        failure = [
          'MISSING_INSTALLED_INPUT',
          'Declare zero output power in W without a competing load or conflicting condition.',
        ];
      else if (idle && (use.temperature_point !== 'ambient' || use.temperature_c === undefined))
        failure = [
          'MISSING_INSTALLED_INPUT',
          'Declare the ambient temperature at the measured no-load point.',
        ];
      else if (missing.length)
        failure = [
          'MISSING_INSTALLED_INPUT',
          'Confirm the published conditions for ' + missing.join(', ') + '.',
        ];
      else if (limit === undefined)
        failure = [
          'QUALIFICATION_OR_NORMALIZATION_FAILURE',
          'No unambiguous applicable source value for ' + quantity + ' at this operating point.',
        ];

      // The current draw is demand against an independently declared budget.
      // A strict measured no-load bound establishes only a power inequality.
      const power =
        idle && !failure
          ? supplyPowerUpper('no_load_power_upper', supplyV!, limit!, ids)
          : undefined;
      add(
        use.id + '.' + name,
        use.id,
        failure ? undefined : draw ? budget! >= limit! : idle ? true : supplyV! <= limit!,
        failure?.[1] ??
          (draw
            ? 'Compare the available continuous DC supply budget against published inverter draw. No absolute input limit is inferred.'
            : idle
              ? 'Calculated a strict DC input power bound at the stated no-load test point only.'
              : 'Compare positive DC supply voltage with the published ceiling. Load current and power require separate ratings.'),
        ids,
        {
          port_id,
          ...(draw
            ? { available_a: budget ?? null, published_draw_a: limit ?? null }
            : { input_voltage_v: supplyV ?? null }),
          ...(idle
            ? {
                current_ma_upper: limit ?? null,
                power_w_upper: power ?? null,
                relation: 'less_than',
              }
            : draw
              ? {}
              : { source_ceiling_v: limit ?? null }),
        },
        failure?.[0],
      );
      if (context.rating_applicability)
        checks.at(-1)!.rating_applicability = functionalRatingTrace(
          rows,
          failure ? [] : selected,
          use,
          fn.kind,
          draw ? budget : idle ? undefined : supplyV,
          draw ? 'min' : 'max',
          qualified,
        );
    }
    if (fn.kind === 'inverter' || fn.kind === 'inverter_charger') {
      const standalone = fn.kind === 'inverter';
      const inversion = normalizedMode(use.mode ?? '') === 'inversion';
      if (standalone && !inversion) {
        add(
          use.id + '.mode',
          use.id,
          undefined,
          'The selected standalone inverter only supplies an inversion interpretation',
          fn.source_fact_ids,
        );
        continue;
      }
      inputV();
      const acPath = use.power_path_id
        ? record.power_paths?.find(({ id }) => id === use.power_path_id)
        : undefined;
      const acPort = inversion ? acPath?.to_port : acPath?.from_port;
      const boundAcUse =
        use.ac_relationship &&
        acPort &&
        fn.interfaces.some(({ port_id, domain }) => port_id === acPort && domain === 'ac') &&
        functionalUsesForPath([use], record, acPath!.id).length === 1;
      if (
        use.frequency_hz !== undefined ||
        (context.decision_basis &&
          (use.required_rating_checks?.includes('ac_frequency') || boundAcUse))
      ) {
        // A range published for a selected setting owns this predicate. An
        // unconfirmed setting or out-of-scope range cannot fall back to the
        // factory nominal and thereby supply an installed frequency decision.
        const outputFrequency = facts(['output_frequency_range'], 'ac').some((fact) =>
          functionalModeApplies(fact, use, fn.kind),
        )
          ? 'output_frequency_range'
          : 'output_frequency_hz';
        bound(
          'frequency',
          [inversion ? outputFrequency : 'input_frequency_range'],
          use.frequency_hz,
          'within',
          'ac',
          undefined,
          context.decision_basis
            ? 'Declare the requested AC frequency for this use. The configured setting and the source-qualified frequency range are independent.'
            : undefined,
        );
      }
      if (inversion) {
        power();
        bound('apparent_power', ['output_apparent_power'], use.apparent_power_va, 'max', 'ac');
        const outputVoltage =
          use.required_rating_checks?.includes('ac_output_voltage_tolerance') ||
          facts(['output_voltage_tolerance_range'], 'ac').some((fact) =>
            functionalModeApplies(fact, use, fn.kind),
          )
            ? 'output_voltage_tolerance_range'
            : 'output_voltage_nominal';
        bound('output_voltage', [outputVoltage], use.output_voltage_v, 'within', 'ac');
        const maximum = ['output_current_max'];
        const qualifiedCurrent = ['output_current'];
        const checkMaximum =
          use.required_rating_checks?.includes('maximum_ac_output_current') ||
          (use.current_a !== undefined && facts(maximum, 'ac').length > 0);
        // Compare an explicit maximum and a qualified output rating separately.
        // A qualified output rating cannot replace a required published maximum.
        if (checkMaximum) bound('output_current', maximum, use.current_a, 'max', 'ac');
        if (use.current_a !== undefined && facts(qualifiedCurrent, 'ac').length)
          bound(
            checkMaximum ? 'qualified_output_current' : 'output_current',
            qualifiedCurrent,
            use.current_a,
            'max',
            'ac',
          );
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
        const charge = value(['charge_current'], 'dc');
        const chargeLimit =
          charge && numeric(charge.value) && use.output_voltage_v !== undefined
            ? calculation(
                use.id + '.charge_power_limit',
                'Pcharge_supported = Icharge_qualified * Vdc_output_actual',
                { current_a: charge.value, voltage_v: use.output_voltage_v },
                charge.value * use.output_voltage_v,
                'W',
                charge.ids,
                ['Supported installed charging point, not an independent published watt rating'],
              )
            : undefined;
        add(
          use.id + '.charge_power',
          use.id,
          chargeLimit === undefined || use.output_power_w === undefined
            ? undefined
            : use.output_power_w <= chargeLimit,
          'Charging power uses source-qualified current and separately checked actual DC output voltage',
          charge?.ids ?? [],
          { actual_power_w: use.output_power_w ?? null, limit_w: chargeLimit ?? null },
        );
      } else if (use.mode === 'bypass') {
        bound('output_voltage', ['input_voltage_range'], use.output_voltage_v, 'within', 'ac');
        bound(
          'transfer_current',
          ['transfer_current', 'transfer_capacity'],
          use.bypass_load_a,
          'max',
          'ac',
        );
        const transfer = value(['transfer_current', 'transfer_capacity'], 'ac');
        const watts =
          transfer &&
          numeric(transfer.value) &&
          use.output_voltage_v !== undefined &&
          use.power_factor !== undefined &&
          use.power_factor > 0 &&
          use.power_factor <= 1
            ? calculation(
                use.id + '.transfer_power_limit',
                'Ptransfer_supported = Itransfer_rated * Vac * explicit_load_power_factor',
                {
                  current_a: transfer.value,
                  voltage_v: use.output_voltage_v,
                  power_factor: use.power_factor,
                },
                transfer.value * use.output_voltage_v * use.power_factor,
                'W',
                transfer.ids,
                [
                  'Derived real-power budget for this load PF; never a publisher W-vs-VA substitution',
                ],
              )
            : undefined;
        add(
          use.id + '.transfer_power',
          use.id,
          watts === undefined || use.output_power_w === undefined
            ? undefined
            : use.output_power_w <= watts,
          'Source-qualified transfer current and explicit load PF define this pass-through power budget',
          transfer?.ids ?? [],
          { actual_power_w: use.output_power_w ?? null, limit_w: watts ?? null },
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
      if (!standalone && (use.bypass_load_a !== undefined || use.charger_input_a !== undefined)) {
        const loaded = use.efficiency_assumption;
        const pointInput =
          use.output_power_w !== undefined &&
          use.input_voltage_v !== undefined &&
          use.input_power_factor !== undefined &&
          loaded?.rationale.trim()
            ? use.output_power_w / loaded.fraction / (use.input_voltage_v * use.input_power_factor)
            : undefined;
        if (context.operating_point && pointInput !== undefined && use.power_path_id !== undefined)
          calculation(
            use.id + '.own_ac_input_current',
            'Iown = Pout / eta / (Vac_input * explicit_input_PF)',
            {
              output_power_w: use.output_power_w!,
              efficiency: loaded!.fraction,
              voltage_v: use.input_voltage_v!,
              input_power_factor: use.input_power_factor!,
            },
            pointInput,
            'A',
            [],
            [loaded!.rationale],
          );
        const pointExtra =
          use.mode === 'bypass'
            ? use.charger_input_a
            : use.mode === 'charging'
              ? use.bypass_load_a
              : undefined;
        const pointTotal =
          pointInput === undefined || pointExtra === undefined
            ? undefined
            : pointInput + pointExtra;
        const total = context.operating_point
          ? pointTotal === undefined
            ? undefined
            : calculation(
                use.id + '.shared_ac_current',
                'Iac_input_total = selected_path_output_W / eta_loaded / (Vac_input * explicit_input_PF) + other_declared_input_A',
                {
                  output_power_w: use.output_power_w!,
                  efficiency: loaded!.fraction,
                  voltage_v: use.input_voltage_v!,
                  input_power_factor: use.input_power_factor!,
                  other_input_a: pointExtra!,
                },
                pointTotal,
                'A',
                [],
                [
                  'Explicit hypothetical loaded input point; no output-PF reuse or idle/standby default',
                ],
              )
          : use.bypass_load_a === undefined || use.charger_input_a === undefined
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
        // A charger-input rating scopes the charging leg of the simultaneous
        // service. The total already includes pass-through demand and answers
        // the independent common-input ceiling and fitted source-limit checks.
        if (
          (use.mode === 'charging' || use.mode === 'bypass') &&
          facts(['charger_ac_input_current'], 'ac').length
        )
          bound(
            'charger_input_current',
            ['charger_ac_input_current'],
            use.mode === 'charging' && context.operating_point
              ? (pointInput ?? use.charger_input_a)
              : use.charger_input_a,
            'max',
            'ac',
          );
        bound(
          'input_current',
          ['input_current_max', 'ac_input_current_per_leg'],
          total,
          'max',
          'ac',
        );
      }
      const bond = value(inversion ? ['neutral_bond_inverting'] : ['neutral_bond_charging']);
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
          profiles: [profile],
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
      // A lower supply boundary can disqualify a point independently. It
      // supplies neither an upper boundary nor a startup or standby rating.
      if (facts(['minimum_supply_voltage'], 'dc').length)
        bound(
          'minimum_supply_voltage',
          ['minimum_supply_voltage'],
          use.input_voltage_v,
          'min',
          'dc',
        );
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
      const currentMeasurement =
        context.rating_applicability === functionalMeasurementApplicabilityBasis;
      const scope =
        currentMeasurement && a
          ? publishedMeasurementApplicability(
              'dc_current',
              a,
              use.measured_current_a,
              use.temperature_point === 'ambient' ? use.temperature_c : undefined,
            )
          : undefined;
      const applicable =
        accuracy &&
        a &&
        a.electrical_domain === 'dc' &&
        a.basis !== 'unknown' &&
        a.basis === use.accuracy_basis &&
        use.measured_current_a !== undefined &&
        (currentMeasurement
          ? scope?.status === 'applicable' &&
            (a.basis !== 'full_scale' || !!a.range) &&
            accuracy.value === a.percent &&
            !!a.domain_evidence_ids?.length
          : a.range &&
            within(use.measured_current_a, a.range) === true &&
            a.temperature_c &&
            use.temperature_c !== undefined &&
            within(use.temperature_c, a.temperature_c) === true) &&
        (a.required_shunt_a === undefined ||
          (shunt?.current_a === a.required_shunt_a &&
            shunt?.drop_mv === a.required_shunt_drop_mv &&
            (!currentMeasurement || a.required_shunt_drop_mv !== undefined)));
      add(
        use.id + '.accuracy',
        use.id,
        applicable && numeric(accuracy.value) && use.required_accuracy_percent !== undefined
          ? accuracy.value <= use.required_accuracy_percent
          : undefined,
        currentMeasurement
          ? 'Compare accuracy at the exact DC sample and denominator within the published measurement and shunt conditions. Calibration remains an independent prerequisite.'
          : 'Accuracy requires source denominator, DC measurement domain, range, reference shunt and applicable temperature; calibration is a separate prerequisite',
        currentMeasurement
          ? [
              ...new Set([
                ...(accuracy?.ids ?? []),
                ...(a?.evidence_ids ?? []),
                ...(a?.domain_evidence_ids ?? []),
              ]),
            ]
          : (accuracy?.ids ?? []),
        currentMeasurement
          ? {
              scope: scope ?? null,
              basis: a?.basis ?? null,
              sample_a: use.measured_current_a ?? null,
            }
          : undefined,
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
            fn.source_fact_ids,
            {
              rule: 'ordinary_contact_is_not_ocpd',
              prospective_fault_a: use.prospective_fault_a,
              premise_origin: 'source_owned_function_identity_requires_admission',
            },
          );
      } else {
        if (use.concurrent_branch_currents_a) {
          const currents = use.concurrent_branch_currents_a;
          const sum = calculation(
            use.id + '.simultaneous_output',
            'I_total = sum(I_branch)',
            Object.fromEntries(currents.map((a, i) => ['branch_' + i, a])),
            currents.reduce((n, a) => n + a, 0),
            'A',
            [],
            [
              'All requested branch loads are simultaneous. No branch or fitted circuit permission.',
            ],
          );
          bound('total_current', ['maximum_total_current'], sum, 'max', 'dc', ['absolute']);
        }
        bound('branches', ['branch_count'], use.branch_count ?? use.parallel_count);
        const branchCount = use.branch_count ?? use.parallel_count;
        const branches = use.branch_circuits;
        if (branches && new Set(branches.map((b) => b.id)).size !== branches.length)
          throw new TypeError('Duplicate installed branch circuit');
        const proofs = branches?.map((b) =>
          evaluateCircuitRatingWitness(b.protection, b.voltage_v, b.current_a, instances, catalog),
        );
        const complete = branchCount !== undefined && branches?.length === branchCount;
        add(
          use.id + '.branch_protection',
          use.id,
          proofs?.some((p) => p.supported === false)
            ? false
            : !complete || !proofs || proofs.some((p) => p.supported === undefined)
              ? undefined
              : true,
          'Every declared installed branch needs its exact external protective witness and conductor budgets; a suggested upstream fuse is not a fitted branch OCPD',
          proofs?.flatMap((p) => p.fact_ids) ?? [],
          { expected_branches: branchCount ?? null, proofs: proofs ?? null },
        );
        const branchCurrent = branches?.reduce((n, b) => n + b.current_a, 0);
        add(
          use.id + '.branch_budget',
          use.id,
          !complete ||
            branchCurrent === undefined ||
            use.current_a === undefined ||
            use.input_voltage_v === undefined
            ? undefined
            : branchCurrent <= use.current_a &&
                branches!.every((b) => b.voltage_v === use.input_voltage_v),
          'Explicit simultaneous branch currents cannot exceed the declared distribution input budget; no diversity or branch-voltage conversion inferred',
          fn.source_fact_ids,
          { branch_current_a: branchCurrent ?? null, input_current_a: use.current_a ?? null },
        );
      }
      const protection = evaluateCircuitRatingWitness(
        use.circuit_protection,
        use.input_voltage_v,
        use.current_a,
        instances,
        catalog,
      );
      add(
        use.id + '.conductor_protection',
        use.id,
        protection.supported,
        protection.reason,
        protection.fact_ids,
        protection.inputs,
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
      ]).filter((f) => !isInverterNoLoadMeasurement(f));
      if (
        consumption.length === 1 &&
        consumption[0]!.normalized.unit === 'mA' &&
        numeric(consumption[0]!.normalized.value)
      ) {
        const f = consumption[0]!,
          current = f.normalized.value as number;
        const amount = supplyPowerUpper('supply_power_upper', use.input_voltage_v, current, [f.id]);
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
    if (
      use.required_rating_checks?.includes('ambient') ||
      facts(['ambient_temperature_range']).length
    )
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
    if (uses.length > 1) {
      const record = owners.get(uses[0]!.instance_id)!,
        profile = record?.engineering_profile;
      const mode = uses[0]!.profile_ac_mode;
      const inventory = profile?.shared_capacity_inventory?.find((i) => i.mode === mode);
      const complete =
        !!mode &&
        uses.every((u) => u.profile_ac_mode === mode && !!u.power_path_id) &&
        new Set(uses.map((u) => u.power_path_id)).size === uses.length;
      const demands = uses.map((u) => ({
        path_id: u.power_path_id!,
        unit: 'A' as const,
        value: calculations.find((c) => c.id === u.id + '.own_ac_input_current')?.value,
      }));
      const known = complete && inventory && demands.every((d) => d.value !== undefined);
      const envelope = known
        ? evaluateEngineeringEnvelope({
            schema_version: 'engineering-envelope-input.v1',
            profiles: [profile!],
            operating: {
              component_id: record.id,
              mode: mode!,
              demands: demands.map((d) => ({ ...d, value: d.value! })),
              required_capacity_group_ids: inventory!.group_ids,
              ...(uses[0]!.temperature_c === undefined
                ? {}
                : { temperature_c: uses[0]!.temperature_c }),
            },
          })
        : undefined;
      add(
        uses[0]!.id + '.shared_occupancy',
        uses[0]!.instance_id,
        envelope?.checks.some((c) => c.status === 'BLOCKED')
          ? false
          : envelope?.checks.length && envelope.checks.every((c) => c.status === 'ELIGIBLE')
            ? true
            : undefined,
        'Concurrent physical paths require a complete source-owned mode/group inventory and the same existing shared-boundary consumer; loss-inclusive AC input demands are counted once',
        envelope?.checks.flatMap((c) => c.evidence_ids) ?? [],
        {
          mode: mode ?? null,
          // A concurrent use without an assigned path still owns an obligation.
          // Preserve both unknowns in the portable passport without making a demand.
          demands: demands.map((d) => ({
            ...d,
            path_id: d.path_id ?? null,
            value: d.value ?? null,
          })),
          checks: envelope?.checks ?? [],
        },
      );
    }
  for (const c of context.connections ?? []) {
    const from = state.get(c.from_use_id),
      to = state.get(c.to_use_id);
    if (!from || !to) throw Error('Functional connection references a missing use');
    const fp = from.fn.interfaces.find((i) => i.port_id === c.from_port_id),
      tp = to.fn.interfaces.find((i) => i.port_id === c.to_port_id);
    if (!fp || !tp) throw Error('Functional connection references a missing interface');
    if (
      from.fn.kind === 'charge_controller' &&
      (fp.role === 'load' || from.use.mode === 'load_output')
    )
      add(
        c.id + '.controller_output_role',
        c.id,
        fp.role === 'load' && from.use.mode === 'load_output' && c.kind !== 'charging',
        'A dedicated controller load output cannot deliver regulated battery charging or inherit the charging operation.',
        fp.source_fact_ids,
      );
    add(
      c.id + '.domain',
      c.id,
      fp.domain === tp.domain,
      'Physical electrical domains must match; a wire does not convert voltage',
      [...from.fn.source_fact_ids, ...to.fn.source_fact_ids],
      {
        declared_from_domain: fp.domain,
        declared_to_domain: tp.domain,
        premise_origin: 'source_owned_interfaces_require_admission',
      },
    );
    if (c.kind === 'measurement') {
      if (context.operating_point) {
        const expected =
          from.use.current_a === undefined || !from.use.direction || !c.measurement_polarity
            ? undefined
            : from.use.current_a *
              (from.use.direction === 'reverse' ? -1 : 1) *
              (c.measurement_polarity === 'negative_forward' ? -1 : 1);
        add(
          c.id + '.measured_path_current',
          c.id,
          expected === undefined || to.use.measured_current_a === undefined
            ? undefined
            : expected === to.use.measured_current_a,
          'A point-scoped series shunt measures the linked path current with explicit installer polarity; a separate nameplate transfer cannot supply the actual current or orientation',
          [...from.fn.source_fact_ids, ...to.fn.source_fact_ids],
          {
            expected_current_a: expected ?? null,
            measured_current_a: to.use.measured_current_a ?? null,
          },
        );
      }
      add(
        c.id + '.relationship',
        c.id,
        to.fn.kind === 'monitor' && tp.role === 'sense',
        'Sense relationship is separate from the power circuit; no monitor capacity contribution',
      );
    } else {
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
        'Project-declared connected boundary voltages must agree; this wire-intent contradiction does not establish a product interface rating',
        [],
        {
          from_voltage_v: voltageFrom ?? null,
          to_voltage_v: voltageTo ?? null,
          premise_origin: 'explicit_installed_project_boundaries',
        },
        undefined,
        true,
      );
      if (c.kind === 'charging') {
        add(
          c.id + '.regulated_charge',
          c.id,
          (from.fn.kind === 'charge_controller' &&
            fp.role !== 'load' &&
            from.use.mode !== 'load_output') ||
            from.fn.kind === 'inverter_charger',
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
        const separatedChargeDuty = context.duty_binding === 'functional-rating-duty.v2';
        const currentLimit = to.draft.facts.filter(
          (f) =>
            f.quantity === 'charge_current' &&
            (separatedChargeDuty
              ? f.basis === 'continuous'
              : ['continuous', 'absolute', 'operating'].includes(f.basis)) &&
            functionalFactApplies(f, to.use, separatedChargeDuty, false, to.fn.kind),
        );
        const chargeRestrictions = separatedChargeDuty
          ? functionalRatingTrace(
              to.draft.facts.filter((fact) => fact.quantity === 'charge_current'),
              [],
              to.use,
              to.fn.kind,
              settings?.max_current_a,
              'max',
              (fact) => functionalFactApplies(fact, to.use, true, false, to.fn.kind),
            )
          : undefined;
        const chargeExceeded = chargeRestrictions?.hard_restriction_fact_ids ?? [];
        const chargeUnknown = chargeRestrictions?.unresolved_hard_restriction_fact_ids ?? [];
        const limits = currentLimit.map((f) => f.normalized.value).filter(numeric);
        const applicableLimit = limits.length && new Set(limits).size === 1 ? limits[0] : undefined;
        // A programmed charge ceiling is a continuous setting. Its own source
        // comparison can reject the setting even if actual routed demand is absent.
        const outer =
          to.fn.kind === 'battery' &&
          batteryFunctionalCeiling(to.draft, { ...to.use, rating_basis: 'continuous' }, 'current');
        const configured = outer
          ? compareBatteryCeiling(outer, settings?.max_current_a, applicableLimit, limits)
          : undefined;
        const configuredTest = configured
          ? configured.test
          : settings && applicableLimit !== undefined
            ? settings.max_current_a <= applicableLimit
            : undefined;
        add(
          c.id + '.charge_current',
          c.id,
          chargeExceeded.length
            ? false
            : configuredTest !== false && chargeUnknown.length
              ? undefined
              : configuredTest,
          chargeExceeded.length
            ? 'The configured charger exceeds a published absolute charge restriction'
            : (configured?.reason ??
                'Continuous battery charge acceptance is distinct from recommended current or BMS trip/peak rating'),
          [
            ...(outer ? outer.ids : []),
            ...currentLimit.map((f) => f.id),
            ...chargeExceeded,
            ...chargeUnknown,
          ],
          configured?.inputs,
        );
        const batteryChecks = checks.filter(
          (check) => check.subject === to.use.id && !check.id.endsWith('.authority'),
        );
        add(
          c.id + '.acceptance',
          c.id,
          batteryChecks.some((check) => check.truth === 'NO')
            ? false
            : !batteryChecks.length || batteryChecks.some((check) => check.truth === 'UNKNOWN')
              ? undefined
              : true,
          'The exact receiving battery use must satisfy its BMS, temperature, heater/recovery, current and installed protection checks; matching charger scalars cannot replace them',
          batteryChecks.flatMap((check) => check.fact_ids),
          {
            battery_use_id: to.use.id,
            required_checks: batteryChecks.map((check) => ({ id: check.id, truth: check.truth })),
          },
        );
      }
    }
    const installed = c.installation;
    const protection = evaluateCircuitRatingWitness(
      installed?.protection,
      installed?.voltage_v,
      installed?.current_a,
      instances,
      catalog,
    );
    const groups =
      installed &&
      fp.physical_terminal_status === 'source_grouped' &&
      tp.physical_terminal_status === 'source_grouped' &&
      fp.physical_terminal_group_id === installed.from_terminal_group_id &&
      tp.physical_terminal_group_id === installed.to_terminal_group_id;
    const point =
      installed && c.kind !== 'measurement'
        ? from.use.output_voltage_v === undefined || to.use.input_voltage_v === undefined
          ? undefined
          : installed.voltage_v === from.use.output_voltage_v &&
            installed.voltage_v === to.use.input_voltage_v
        : undefined;
    add(
      c.id + '.installation',
      c.id,
      protection.supported === false || point === false
        ? false
        : !groups ||
            protection.supported === undefined ||
            (c.kind !== 'measurement' && point === undefined)
          ? undefined
          : true,
      'Exact source terminal groups and explicit installed circuit coordination are required; group connectivity is not individual pin polarity, trip selectivity or certification',
      [...from.fn.source_fact_ids, ...to.fn.source_fact_ids, ...protection.fact_ids],
      {
        installation: installed ?? null,
        source_terminal_groups: {
          from: fp.physical_terminal_group_id ?? null,
          to: tp.physical_terminal_group_id ?? null,
        },
        protection: protection.inputs,
      },
    );
  }
  return {
    version: FUNCTIONAL_ENGINEERING_VERSION,
    rule_data: context.rating_applicability
      ? {
          ...structuredClone(functionalRuleData),
          version:
            context.duty_binding === 'functional-rating-duty.v2'
              ? '2.5.0'
              : context.duty_binding
                ? '2.4.0'
                : context.rating_applicability === functionalMeasurementApplicabilityBasis
                  ? '2.3.0'
                  : '2.2.0',
          assumptions: [
            ...functionalRuleData.assumptions,
            'Exact published rating conditions retain their source and observation values. An independently applicable absolute restriction can be adverse while another rating remains unresolved.',
          ],
        }
      : structuredClone(functionalRuleData),
    diagnostic_status: checks.some((c) => c.truth === 'NO')
      ? 'BLOCKED'
      : checks.some((c) => c.truth === 'UNKNOWN') || !checks.length
        ? 'UNRESOLVED'
        : 'SATISFIED',
    authority: 'PROVISIONAL_DIAGNOSTIC_ONLY',
    checks,
    calculations,
    ...(context.headroom_preferences
      ? {
          operating_headroom: context.headroom_preferences.map((preference) => {
            const check = checks.find((c) => c.id === preference.check_id);
            const inputs = check?.inputs as
              { actual?: unknown; source?: unknown; comparison?: unknown } | undefined;
            const upper =
              inputs?.source && typeof inputs.source === 'object' && 'max' in inputs.source
                ? inputs.source.max
                : inputs?.source;
            return evaluateOperatingHeadroom(
              preference,
              check
                ? {
                    truth: check.truth,
                    ...(inputs?.comparison === 'max' && typeof inputs.actual === 'number'
                      ? { actual: inputs.actual }
                      : {}),
                    ...(inputs?.comparison === 'max' && typeof upper === 'number'
                      ? { limit: upper }
                      : {}),
                    fact_ids: check.fact_ids,
                  }
                : undefined,
            );
          }),
        }
      : {}),
  };
}

function evaluateFunctionalArrays(
  context: FunctionalEngineeringContext,
  states: Map<
    string,
    {
      use: FunctionalEngineeringUse;
      record: ComponentLibraryRecord;
      draft: SourceGroundedDraft;
      fn: EngineeringFunction;
    }
  >,
  owners: Map<string, ComponentLibraryRecord | undefined>,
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
    const isolated = array.controller_use_id === null;
    if (
      array.strings.some((s) =>
        isolated ? s.terminal_id !== null || s.tracker_id !== null : s.terminal_id === null,
      )
    )
      throw Error('A proposed source cannot invent an input or tracker');
    if (
      array.unavailable_pmax_members?.some(
        (id) => !array.strings.some((s) => s.module_instance_ids.includes(id)),
      )
    )
      throw Error('A power withdrawal must name an actual member');
    const controller = isolated ? undefined : states.get(array.controller_use_id!);
    const controllerUse = context.uses.find((use) => use.id === array.controller_use_id);
    const record = controllerUse && owners.get(controllerUse.instance_id);
    const rule = record?.conditional_engineering;
    const path = record?.power_paths?.find((edge) => edge.id === controllerUse?.power_path_id);
    // Some admitted production controllers have an exact conditional PV path
    // but lack the optional authored functional profile. Keep module arithmetic
    // and physical circuit checks available without inventing that profile or
    // its tracker ratings. Phase 3 owns the separate conditional publication.
    const conditionalPath =
      !record?.engineering_profile?.functional_model &&
      rule?.kind === 'pv_voltage' &&
      path?.id === rule.path_id &&
      path.from_port === rule.input_port_id &&
      path.to_port === rule.battery_port_id &&
      path.capability_id === controllerUse?.function_id &&
      controllerUse.mode === 'charging' &&
      controllerUse.direction === 'forward' &&
      array.strings.every((string) => string.terminal_id === path.from_port);
    if (
      !isolated &&
      (!controllerUse ||
        !record ||
        (controller
          ? controller.fn.kind !== 'charge_controller' || controller.use.mode === 'load_output'
          : !conditionalPath))
    )
      throw Error('PV array requires an exact charge-controller use');
    if (!controller)
      add(
        array.id + '.controller_profile',
        array.id,
        undefined,
        isolated
          ? 'No exact controller use. Evaluate only source-owned series measurements.'
          : 'The selected controller has a conditional PV path but no source-owned functional tracker profile',
      );
    const controllerRating = (quantities: string[], sourceMode?: string) =>
      controller &&
      functionalRating(
        sourceMode
          ? {
              ...controller.draft,
              facts: controller.draft.facts.filter((f) => f.mode === sourceMode),
            }
          : controller.draft,
        controller.use,
        quantities,
        false,
      );
    if (
      array.operating_input_voltage_v !== undefined &&
      controllerUse?.input_voltage_v !== undefined &&
      array.operating_input_voltage_v !== controllerUse.input_voltage_v
    )
      throw Error('Conflicting array/controller operating input voltage');
    const operatingInputVoltage = array.operating_input_voltage_v ?? controllerUse?.input_voltage_v;
    if (
      controllerUse &&
      (context.arrays ?? []).filter(
        (a) =>
          context.uses.find((use) => use.id === a.controller_use_id)?.instance_id ===
          controllerUse.instance_id,
      ).length !== 1
    )
      throw Error(
        'One physical controller input budget cannot be split into independently evaluated arrays',
      );
    // Missing tracker ownership is a property of each proposed string.
    // Never merge two unknowns into a parallel group or let a manufactured
    // tracker name acquire a physical topology or a published budget.
    const keys = new Map(array.strings.map((s) => [s, s.tracker_id ?? 'unassigned.' + s.id]));
    if (array.strings.some((s) => s.tracker_id === null)) {
      const assigned = new Set(array.strings.map((s) => s.tracker_id));
      if (new Set(array.strings.map((s) => s.id)).size !== array.strings.length)
        throw Error('Ambiguous proposed PV string identity');
      if (array.strings.some((s) => s.tracker_id === null && assigned.has(keys.get(s)!)))
        throw Error('Ambiguous tracker diagnostic identity');
    }
    const memberValidity: {
      instance_id: string;
      source_complete: boolean;
      reference_complete: boolean;
      voltage_complete: boolean;
    }[] = [];
    const stringValidity: {
      string_id: string;
      complete: boolean;
      member_instance_ids: string[];
    }[] = [];
    const used = new Set<string>(),
      groups = new Map<
        string,
        { voc: number; vmp: number; isc: number; imp: number; power: number; ids: string[] }[]
      >();
    const referenceBasis = context.decision_basis === referencePowerDecisionBasis;
    let singleMpp: { value: number; ids: string[] } | undefined;
    const independentVoc = new Map<
      FunctionalPvArray['strings'][number],
      { value: number; ids: string[] }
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
      const vocIds: string[] = [];
      let referenceVoc = 0;
      let vocComplete = true;
      // Each source quantity needs all of its own series members. Partial
      // arithmetic is never inserted into the complete-string inventory.
      const measurements = new Map<string, { value: number; ids: string[] }[]>();
      for (const instance of string.module_instance_ids) {
        if (used.has(instance)) throw Error('Physical PV module reused across strings');
        used.add(instance);
        const record = owners.get(instance),
          profile = record?.engineering_profile,
          pv = profile?.pv;
        if (!record || !profile?.functional_model?.functions.some((f) => f.kind === 'pv_source'))
          throw Error('PV inventory references a missing/non-source physical module');
        const withheld = array.unavailable_pmax_members?.includes(instance);
        if (withheld)
          add(
            array.id + '.' + instance + '.power_evidence',
            array.id,
            undefined,
            'The request withdraws Pmax on this member only.',
            [],
            { member: instance },
            'SOURCE_NOT_ESTABLISHED',
          );
        const missingCapacity = !pv?.vmp_v || !pv.isc_a || !pv.imp_a || !pv.pmax_w;
        if (
          !pv?.reference_cell_c ||
          !pv.irradiance_w_m2 ||
          !pv.spectrum ||
          (!context.decision_basis && (!pv.voc_v || missingCapacity))
        ) {
          complete = false;
          vocComplete = false;
          memberValidity.push({
            instance_id: instance,
            source_complete: false,
            reference_complete: false,
            voltage_complete: false,
          });
          if (context.decision_basis)
            add(
              array.id + '.' + instance + '.cold_voc',
              array.id,
              undefined,
              'Qualify the exact module open-circuit voltage and its published reference conditions.',
            );
          continue;
        }
        const point = authoredPvPoint(profile);
        const { referenceBound, bound, referenceIds } = point;
        const sourceBound = point.sourceBound && !withheld;
        const reference =
          array.cell_temperature_c === pv.reference_cell_c.value &&
          array.irradiance_w_m2 === pv.irradiance_w_m2.value &&
          array.spectrum === pv.spectrum.value;
        const voltageBound = bound.has('voc_v');
        if (context.decision_basis) {
          if (reference)
            for (const key of bound) {
              if (withheld && key === 'pmax_w') continue;
              const rating = pv[key]!;
              const values = measurements.get(key) ?? [];
              values.push({ value: rating.value, ids: [...rating.evidence_ids, ...referenceIds] });
              measurements.set(key, values);
            }
          if (voltageBound && reference && pv.voc_v) {
            referenceVoc += pv.voc_v.value;
            vocIds.push(...pv.voc_v.evidence_ids, ...referenceIds);
          } else vocComplete = false;
        }
        const voltageSupported = context.decision_basis ? voltageBound : sourceBound;
        let moduleVoc = voltageSupported && reference ? pv.voc_v?.value : undefined;
        const coefficient = pv.coefficients?.voc;
        if (
          voltageSupported &&
          pv.voc_v &&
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
        if (context.decision_basis || sourceBound)
          add(
            array.id + '.' + instance + '.cold_voc',
            array.id,
            moduleVoc === undefined ? undefined : true,
            voltageSupported
              ? 'Voc correction requires the published coefficient validity domain; no beta-Vmp or coefficient extrapolation'
              : 'Qualify the exact module open-circuit voltage and its published reference conditions.',
            [...(pv.voc_v?.evidence_ids ?? []), ...(coefficient?.evidence_ids ?? [])],
          );
        memberValidity.push({
          instance_id: instance,
          source_complete: sourceBound,
          reference_complete:
            referenceBound && reference && (sourceBound || !!context.decision_basis),
          voltage_complete: moduleVoc !== undefined,
        });
        if (!sourceBound || !pv.voc_v) {
          complete = false;
          if (pv.voc_v && !withheld)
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
        if (moduleVoc === undefined || !reference) complete = false;
        voc += moduleVoc ?? 0;
        vmp += pv.vmp_v!.value;
        power += pv.pmax_w!.value;
        if (
          (isc !== undefined && isc !== pv.isc_a!.value) ||
          (imp !== undefined && imp !== pv.imp_a!.value)
        )
          complete = false;
        isc = pv.isc_a!.value;
        imp = pv.imp_a!.value;
        ids.push(
          ...pv.voc_v.evidence_ids,
          ...pv.vmp_v!.evidence_ids,
          ...pv.isc_a!.evidence_ids,
          ...pv.imp_a!.evidence_ids,
          ...pv.pmax_w!.evidence_ids,
          ...pv.reference_cell_c.evidence_ids,
          ...pv.irradiance_w_m2.evidence_ids,
          ...pv.spectrum.evidence_ids,
        );
      }
      stringValidity.push({
        string_id: string.id,
        complete: complete && isc !== undefined && imp !== undefined,
        member_instance_ids: [...string.module_instance_ids],
      });
      if (context.decision_basis && vocComplete)
        independentVoc.set(string, { value: referenceVoc, ids: vocIds });
      const series = string.module_instance_ids.length;
      const common = (key: string) => {
        const points = measurements.get(key);
        return points?.length === series && points.every((p) => p.value === points[0]!.value);
      };
      // Pmax adds in series at a common MPP current and published environment.
      // Do not require Isc, Voc or field multipliers to compare these reference
      // watts. They remain mandatory for their own operating/safety decisions.
      const powerPoints = measurements.get('pmax_w');
      if (
        referenceBasis &&
        array.strings.length === 1 &&
        powerPoints?.length === series &&
        (series === 1 || common('imp_a'))
      ) {
        singleMpp = {
          value: powerPoints.reduce((total, p) => total + p.value, 0),
          ids: [
            ...new Set(
              [...powerPoints, ...(series === 1 ? [] : measurements.get('imp_a')!)].flatMap(
                (p) => p.ids,
              ),
            ),
          ],
        };
      }
      if (!complete || isc === undefined || imp === undefined) {
        if (context.decision_basis) {
          // Open-circuit voltage adds without a current premise. Power and
          // MPP voltage require a shared MPP current for a series chain, but
          // one panel's own published point needs no additional module.
          for (const [key, name, unit] of [
            ['voc_v', 'voc', 'V'],
            ['vmp_v', 'vmp', 'V'],
            ['imp_a', 'imp', 'A'],
            ['isc_a', 'isc', 'A'],
            ['pmax_w', 'pmax', 'W'],
          ] as const) {
            const points = measurements.get(key);
            if (points?.length !== series) continue;
            const current = unit === 'A';
            const sharedCurrent = series > 1 && (key === 'vmp_v' || key === 'pmax_w');
            if ((current && !common(key)) || (sharedCurrent && !common('imp_a'))) continue;
            const value = current
              ? points[0]!.value
              : points.reduce((total, p) => total + p.value, 0);
            calculate(
              array.id + '.' + string.id + '.' + name,
              current
                ? 'Series current at the common published reference point'
                : 'Sum of series members at the common published reference point',
              { series, reference_value: value },
              value,
              unit,
              [
                ...new Set(
                  [...points, ...(sharedCurrent ? measurements.get('imp_a')! : [])].flatMap(
                    (p) => p.ids,
                  ),
                ),
              ],
              [
                'Independent reference measurement only. Array completeness, tracker ownership and operating limits remain separate.',
              ],
            );
          }
        }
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
      if (isolated) {
        calculate(
          array.id + '.' + string.id + '.isc',
          'Isc at the common series reference point',
          input,
          isc,
          'A',
          ids,
        );
        calculate(
          array.id + '.' + string.id + '.pmax',
          'Sum of series member powers at the common MPP current',
          input,
          power,
          'W',
          ids,
        );
      }
      const group = groups.get(keys.get(string)!) ?? [];
      group.push({ voc, vmp, isc, imp, power, ids });
      groups.set(keys.get(string)!, group);
    }
    if (!controllerUse || !record) {
      for (const gate of ['whole_input_isc', 'power_budget'])
        add(
          array.id + '.' + gate,
          array.id,
          undefined,
          'Bind the exact controller and source input before comparing array limits.',
          [],
          { member_validity: memberValidity, string_validity: stringValidity },
          'FUNCTION_OR_PORT_CONTRACT_GAP',
        );
      continue;
    }
    const allStrings = [...groups.values()].flat();
    let totalIsc = 0,
      totalPower = 0;
    let completeGroups = true;
    const groupValidity: {
      tracker_id: string | null;
      voltage_model: boolean;
      grouping: boolean | null;
      included: boolean;
    }[] = [];
    // The declared layout owns the obligation, even when no string qualifies
    // for power or current arithmetic. The old snapshots used qualified groups.
    const trackers = context.decision_basis ? new Set(keys.values()) : groups.keys();
    for (const tracker of trackers) {
      const strings = groups.get(tracker) ?? [];
      const declaredStrings = array.strings.filter((s) => keys.get(s) === tracker);
      const assignment = declaredStrings[0]!.tracker_id;
      const trackerContract =
        assignment === null
          ? undefined
          : record.engineering_profile?.trackers?.find((t) => t.id === assignment);
      const complete = strings.length === declaredStrings.length;
      const equalVoltage =
        strings.length > 0 &&
        strings.every((s) => s.voc === strings[0]!.voc && s.vmp === strings[0]!.vmp);
      const ownedTerminals =
        trackerContract?.grouping_status === 'source_supported'
          ? trackerContract.terminal_ids
          : undefined;
      const ownership = ownedTerminals
        ? declaredStrings.every((s) => ownedTerminals.includes(s.terminal_id!))
        : undefined;
      const parallel = declaredStrings.length > 1;
      const permission =
        trackerContract?.grouping_status === 'source_supported'
          ? trackerContract.input_sharing
          : undefined;
      const sharing =
        !parallel || permission === 'permitted'
          ? true
          : permission === 'prohibited'
            ? false
            : undefined;
      // An established prohibition or ownership mismatch remains adverse when
      // electrical evidence is incomplete. A positive result needs all three.
      const grouping =
        ownership === false || sharing === false
          ? false
          : ownership === true && sharing === true && complete
            ? true
            : undefined;
      const legacyGrouping = ownership === true && (!parallel || permission === 'permitted');
      const included =
        equalVoltage && complete && (context.decision_basis ? grouping === true : legacyGrouping);
      groupValidity.push({
        tracker_id: assignment,
        voltage_model: equalVoltage,
        grouping: context.decision_basis ? (grouping ?? null) : legacyGrouping,
        included,
      });
      if (!included) completeGroups = false;
      // Each established series-string Voc is independently comparable even if
      // parallel behavior is unresolved. No partial current/power bound is used.
      const absolute = controllerRating(['max_input_voc']);
      const openCircuits = context.decision_basis
        ? declaredStrings.map((string) => independentVoc.get(string))
        : strings.map(({ voc, ids }) => ({ value: voc, ids }));
      for (const [index, string] of openCircuits.entries())
        add(
          array.id + '.' + tracker + '.string' + index + '.absolute_voc',
          array.id,
          string && absolute && numeric(absolute.value)
            ? string.value <= absolute.value
            : undefined,
          string
            ? 'Independent qualified series-string open-circuit ceiling; incomplete parallel current cannot erase an established negative'
            : 'Every declared series member needs its own qualified open-circuit voltage at the matching reference point.',
          [...(string?.ids ?? []), ...(absolute?.ids ?? [])],
          { actual_voc: string?.value ?? null, limit: absolute?.value ?? null },
        );
      if (strings.length && !equalVoltage) {
        add(
          array.id + '.' + tracker,
          array.id,
          undefined,
          'Unequal parallel-string I/V requires a source-supported model; no equivalent module invented',
        );
        if (!context.decision_basis) continue;
      }
      const fs = controller?.draft.facts ?? [];
      if (equalVoltage && (complete || !context.decision_basis)) {
        const ids = strings.flatMap((s) => s.ids),
          current = strings.reduce((n, s) => n + s.isc, 0),
          power = strings.reduce((n, s) => n + s.power, 0);
        if (included) {
          totalIsc += current;
          totalPower += power;
        }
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
        const qualify = (q: string) =>
          fs.filter(
            (f) =>
              f.quantity === q &&
              qualifyEngineeringProperty(f).typed &&
              f.conditions.every((c) =>
                controllerUse.conditions.some(
                  (v) =>
                    v.key === c.key &&
                    v.unit === c.unit &&
                    (sameEngineeringValue(v.value, c.value) || within(v.value, c.value) === true),
                ),
              ),
          );
        for (const [name, quantity, actual] of [
          ['voc', 'max_input_voc', strings[0]!.voc],
        ] as const) {
          const limits = qualify(quantity);
          const sameLimit = limits.every((f) =>
            sameEngineeringValue(f.normalized, limits[0]!.normalized),
          );
          const limit =
            limits.length && sameLimit && numeric(limits[0]!.normalized.value)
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
      }
      const terminals = array.strings
        .filter((s) => keys.get(s) === tracker)
        .map((s) => s.terminal_id);
      add(
        array.id + '.' + tracker + '.grouping',
        array.id,
        context.decision_basis
          ? grouping
          : !trackerContract || trackerContract.grouping_status !== 'source_supported'
            ? undefined
            : terminals.every((id) => trackerContract.terminal_ids?.includes(id!)) &&
              (strings.length === 1 || trackerContract.input_sharing === 'permitted'),
        !context.decision_basis
          ? 'Exact source-owned tracker/terminal grouping and parallel sharing required; an invented label cannot duplicate capacity'
          : ownership === false
            ? 'One or more declared terminals are outside the exact source-owned tracker group.'
            : sharing === false
              ? 'The source prohibits parallel strings on this tracker.'
              : ownership === undefined
                ? 'Exact source evidence of tracker and terminal ownership is required.'
                : sharing === undefined
                  ? 'The source has not established sharing permission for multiple declared strings on this tracker.'
                  : !complete
                    ? 'Every declared string needs a complete qualified source and reference point.'
                    : 'Tracker ownership, applicable sharing permission and the declared string inventory are established.',
        trackerContract?.evidence_ids ?? [],
        context.decision_basis
          ? {
              declared_strings: declaredStrings.map(({ id }) => id),
              qualified_strings: strings.length,
              terminals,
              ownership: ownership ?? null,
              parallel_sharing:
                assignment === null && array.strings.length > 1
                  ? null
                  : parallel
                    ? (sharing ?? null)
                    : 'not_required',
              complete,
            }
          : undefined,
      );
      const mode = array.operating_mode;
      // New source-owned wording can require a strict startup comparison.
      // Keep the historical inclusive predicate for its original quantities.
      // An unresolved strict claim withholds that check, even if an older
      // inclusive presentation is present on the same record.
      const exclusiveStart =
        mode === 'start' && fs.some((fact) => fact.quantity === 'startup_delta_exclusive_v');
      const headroom = controllerRating(
        exclusiveStart
          ? ['startup_delta_exclusive_v']
          : mode === 'start'
            ? ['startup_delta_v', 'startup_headroom']
            : ['running_delta_v', 'running_headroom'],
        exclusiveStart ? 'startup' : undefined,
      );
      const batteryVoltage = controllerUse.output_voltage_v;
      add(
        array.id + '.' + tracker + '.headroom',
        array.id,
        !headroom ||
          !numeric(headroom.value) ||
          batteryVoltage === undefined ||
          operatingInputVoltage === undefined ||
          !mode
          ? undefined
          : exclusiveStart
            ? operatingInputVoltage > batteryVoltage + headroom.value
            : operatingInputVoltage >= batteryVoltage + headroom.value,
        exclusiveStart
          ? 'Published strict startup headroom requires PV operating voltage above battery terminal voltage plus the retained difference'
          : 'Source-defined start/run headroom compares actual selected PV operating voltage to battery voltage; STC Vmp alone is not an operating-voltage guarantee',
        headroom?.ids ?? [],
        exclusiveStart
          ? {
              actual_v: operatingInputVoltage ?? null,
              battery_v: batteryVoltage ?? null,
              source_delta_v: headroom?.value ?? null,
              comparison: 'greater_than',
            }
          : undefined,
      );
      const max = trackerContract?.operating_max_v;
      const sourceBasis = trackerContract?.operating_max_basis_evidence;
      // Fresh publisher claims need the installed, verification-aware PV
      // envelope. This shared diagnostic has only a selected operating point
      // and may execute in the browser without local canonical authority.
      const operatingLimit = sourceBasis
        ? undefined
        : trackerContract?.operating_max_basis === 'vmp_envelope' ||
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
        sourceBasis
          ? 'The installed PV envelope owns the verified publication voltage-basis comparison (pv-operating-voltage-basis.v1)'
          : 'Conditional MPPT window uses only the source-qualified voltage basis; absolute Voc never fills this gate',
        max?.evidence_ids ?? [],
      );
    }
    const inputLimit = controllerRating(['max_input_isc']);
    // Common whole-input permission requires the complete electrical/current
    // envelope. No subset is treated as a lower/upper bound: mixed I/V can
    // invalidate even a subtotal. Independent string Voc checks remain visible.
    const completeArray =
      Boolean(array.current_upper_factors) &&
      completeGroups &&
      groupValidity.length > 0 &&
      allStrings.length === array.strings.length &&
      allStrings.length > 0;
    // For exactly one complete string there is no sharing or aggregation
    // uncertainty in a device-wide current comparison. The functional scope
    // must identify the sole solar inlet. Never extrapolate to another input,
    // an incomplete string, a tracker contract or a second parallel string.
    // Older sources retain their grouped-only comparison. The array power
    // and tracker obligations above and below keep their independent gates.
    const inlet = controller?.fn.interfaces.filter((i) => i.role === 'input');
    const authoredPath =
      controller && referenceBasis && context.solar_path_basis === 'reviewed-solar-path.v1'
        ? reviewedSolarPath(controller.draft, controller.fn, record, controllerUse)
        : undefined;
    const authoredCurrent =
      authoredPath &&
      inputLimit?.ids.every((id) =>
        controller!.draft.facts.some(
          (f) =>
            f.id === id &&
            f.basis === 'absolute' &&
            f.direction === 'input' &&
            f.electrical_domain === 'dc' &&
            f.mode === 'pv_input' &&
            f.disposition === 'typed_consumer' &&
            !f.engineering_use,
        ),
      );
    const logicalString =
      !completeArray &&
      context.decision_basis &&
      controller &&
      array.strings.length === 1 &&
      allStrings.length === 1 &&
      !record.engineering_profile?.trackers?.length &&
      inlet?.length === 1 &&
      inlet[0]!.port_id === array.strings[0]!.terminal_id &&
      record.ports?.some(
        (p) => p.id === inlet[0]!.port_id && p.direction === 'input' && p.domain === 'dc',
      ) &&
      (authoredCurrent ||
        (ratedSolarInput(controller.draft, controller.fn)?.bound &&
          controller.draft.facts.some(
            (f) =>
              controller.fn.source_fact_ids.includes(f.id) &&
              f.scope?.electrical_interface === 'charge_controller.input',
          ))) &&
      controllerUse.direction !== 'reverse' &&
      (!controllerUse.mode ||
        ['charge', 'charging', 'solar_charging'].includes(controllerUse.mode)) &&
      (!controllerUse.power_path_id ||
        record.power_paths?.some(
          (p) => p.id === controllerUse.power_path_id && p.from_port === inlet[0]!.port_id,
        )) &&
      array.current_upper_factors
        ? array.strings[0]
        : undefined;
    const currentComplete = completeArray || !!logicalString;
    const upperIsc = array.current_upper_factors
      ? (logicalString ? allStrings[0]!.isc : totalIsc) * array.current_upper_factors.isc
      : undefined;
    add(
      array.id + '.whole_input_isc',
      array.id,
      !currentComplete || !inputLimit || !numeric(inputLimit.value) || upperIsc === undefined
        ? undefined
        : upperIsc > inputLimit.value
          ? false
          : true,
      logicalString
        ? 'A single complete string on the sole declared solar input is comparable to the device current ceiling. Tracker ownership and installation remain independent.'
        : 'Whole-device source-current limit applies to the sum of every explicit string across all tracker labels; incomplete inventory cannot supply a positive total',
      [
        ...(inputLimit?.ids ?? []),
        ...(logicalString ? (authoredPath ?? controller!.fn.source_fact_ids) : []),
        ...allStrings.flatMap((s) => s.ids),
      ],
      {
        complete_array: completeArray,
        declared_strings: array.strings.map((s) => ({
          id: s.id,
          module_instance_ids: s.module_instance_ids,
        })),
        qualified_strings: allStrings.length,
        member_validity: memberValidity,
        string_validity: stringValidity,
        group_validity: groupValidity,
        ...(logicalString ? { single_logical_input: logicalString.terminal_id } : {}),
        upperIsc: currentComplete ? (upperIsc ?? null) : null,
        source_limit: inputLimit?.value ?? null,
      },
    );
    // An explicitly selected solar charging path binds the proposed reference
    // point. It cannot establish MPPT topology, field output or simultaneous
    // operation. Never route around a declared tracker contract or infer a
    // solar inlet from the nominal power figure or from a generated port ID.
    const solar = controller && declaredSolarFunction(controller.draft, controller.fn);
    const input = inlet?.length === 1 ? inlet[0] : undefined;
    const referencePath =
      singleMpp &&
      !completeArray &&
      !record.engineering_profile?.trackers?.length &&
      solar &&
      !restrictedSourceFact(solar) &&
      (!solar.scope?.electrical_interface ||
        solar.scope.electrical_interface === 'charge_controller.input') &&
      input &&
      (authoredPath || input.source_fact_ids.includes(solar.id)) &&
      input.domain === 'dc' &&
      input.direction === 'input' &&
      input.port_id === array.strings[0]!.terminal_id &&
      record.ports?.some(
        (p) => p.id === input.port_id && p.domain === 'dc' && p.direction === 'input',
      ) &&
      controllerUse.direction === 'forward' &&
      ['charge', 'charging', 'solar_charging'].includes(controllerUse.mode ?? '') &&
      (!input.source_mode || input.source_mode === controllerUse.mode) &&
      path &&
      path.from_port === input.port_id &&
      record.capabilities?.some(
        (c) =>
          c.id === path.capability_id &&
          c.type === 'solar_energy_conversion' &&
          c.port_ids?.includes(path.from_port) &&
          c.port_ids.includes(path.to_port),
      ) &&
      controller!.fn.interfaces.some(
        (i) =>
          i.role === 'battery' &&
          i.port_id === path.to_port &&
          i.domain === 'dc' &&
          i.direction === 'output',
      ) &&
      functionalUsesForPath([controllerUse], record, path.id).length === 1
        ? { value: singleMpp.value, ids: [...(authoredPath ?? [solar.id]), ...singleMpp.ids] }
        : undefined;
    const referencePower = completeArray ? totalPower : referencePath?.value;
    const powerFacts = referencePath?.ids ?? allStrings.flatMap((s) => s.ids);
    const scope = referencePath
      ? {
          single_logical_input: input!.port_id,
          reference_path: path!.id,
          members: array.strings[0]!.module_instance_ids,
        }
      : {};
    const nominal = controllerRating(['nominal_pv_power']);
    add(
      array.id + '.power_budget',
      array.id,
      referencePower !== undefined &&
        nominal &&
        numeric(nominal.value) &&
        referencePower <= nominal.value
        ? true
        : undefined,
      'Nominal/clipping power is not an absolute prohibition; source qualifiers and battery-voltage-specific controller policy govern',
      [...(nominal?.ids ?? []), ...powerFacts],
      {
        complete_array: completeArray,
        ...scope,
        nominal_reference_power_w: referencePower ?? null,
        source_nominal_power_w: nominal?.value ?? null,
      },
    );
    const output = controllerUse.output_power_w,
      efficiency = controllerUse.efficiency_assumption;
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
          referencePower !== undefined ? inputPower <= referencePower : undefined,
          referenceBasis
            ? 'Compare the modeled input demand to a complete published MPP budget. This does not prove tracker permission, available irradiance or regulated delivery.'
            : 'Regulated output demand must fit the explicit nominal-reference source budget under the named efficiency assumption; incomplete array inventory cannot supply YES',
          powerFacts,
          {
            ...scope,
            required_input_power_w: inputPower,
            nominal_reference_array_power_w: referenceBasis ? (referencePower ?? null) : totalPower,
          },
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
