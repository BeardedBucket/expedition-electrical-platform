import { hasCurrentTimeCurrentPublications } from './protective-device-time-current.js';
import type { ParallelSharingBasis, SimultaneousDcFault } from './parallel-conductor-bounds.js';
import type {
  AcDesignRequirements,
  AcOperatingFlow,
  AcOperatingState,
  AcStartupStoragePoint,
} from './ac-design-contracts.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { PassportAssumption } from './engineering-passport-contracts.js';
import type { ConductorLeg } from './installed-circuit.js';
import type { ChargingControlPlan } from './charging-control.js';
import type { SupportedBatteryChemistry } from './architecture-generation-contracts.js';
import type { pureSeriesPortVoltageBasis } from './nominal-domain-semantics.js';
import type { PreferenceProfile, RecommendationContext } from './recommendation-contracts.js';

import { usesPhysicalDcFaultGeometry } from './dc-fault-contracts.js';

export interface DcDesignFault {
  readonly assumption_id: string;
  readonly prospective_a: { readonly min: number; readonly max: number };
  readonly working_voltage_v: { readonly min: number; readonly max: number };
  readonly dc_time_constant_ms: number;
  readonly maximum_clearing_s: number;
}

export interface DcDesignSource {
  readonly id: string;
  readonly voltage_v: number;
  readonly maximum_current_a: number;
  readonly voltage_range_v?: { readonly min: number; readonly max: number };
  readonly requires_isolation?: boolean;
  /** This one secondary load uses the opposite directed path of the same converter. */
  readonly reversible?: {
    readonly load_id: string;
    readonly assumption_id: string;
    readonly reverse_fault: DcDesignFault;
    readonly combined_fault: DcDesignFault;
    readonly source_separation: 'confirmed' | 'unresolved';
  };
  /** Fixed generating equipment at this independent DC input. */
  readonly component_id?: string;
  readonly input_fault?: DcDesignFault;
  readonly output_fault?: DcDesignFault;
  readonly regulation?: {
    readonly voltage_target_v: number;
    readonly stage: 'bulk' | 'absorption' | 'float';
    readonly reverse_current_blocking: 'confirmed' | 'unresolved';
  };
}

/** Conditions are project premises for applying the published module model.
 * Array power is supplied explicitly per interval. Irradiance here owns only
 * the electrical envelope's coefficient applicability. */
export interface DcDesignSolar {
  readonly id: string;
  readonly minimum_reference_power_w: number;
  readonly minimum_delivered_energy_wh?: number;
  readonly mounting: {
    readonly usable_width_m: number;
    readonly usable_height_m: number;
    readonly module_gap_m: number;
    readonly maximum_modules: number;
    readonly assumption_id: string;
  };
  readonly cell_conditions?: {
    readonly cold_c: number;
    readonly hot_c: number;
    readonly startup_c: number;
    readonly restart_c: number;
    readonly basis: 'measured_cell' | 'modeled_cell';
    readonly irradiance_w_m2: number;
    readonly spectrum: string;
    readonly isc_upper_factor: number;
    readonly imp_upper_factor: number;
    readonly battery_max_v: number;
    readonly assumption_id: string;
  };
  readonly routing: {
    readonly intermodule_length_m: number;
    readonly string_home_run_length_m: number;
    readonly maximum_string_drop_v: number;
    readonly assumption_id: string;
  };
  readonly resource_assumption_id?: string;
  readonly output_fault?: DcDesignFault;
  readonly string_fault?: DcDesignFault;
  readonly require_string_isolation?: boolean;
  readonly fixed_module_id?: string;
  readonly fixed_module_count?: number;
  readonly fixed_controller_id?: string;
  /** Existing discrete string geometry, independent of its module count. */
  readonly fixed_layout?: { readonly series_count: number; readonly parallel_count: number };
  /** A fixed model is a selection constraint. Retention is explicit. */
  readonly existing?: { readonly modules?: boolean; readonly controller?: boolean };
  readonly regulation?: {
    readonly voltage_target_v: number;
    readonly stage: 'bulk' | 'absorption' | 'float';
    readonly reverse_current_blocking: 'confirmed' | 'unresolved';
  };
}

export interface DcDesignDistributionGroup {
  readonly id: string;
  readonly load_ids: readonly string[];
  readonly charging_source_id?: string;
  readonly feeder_length_m: number;
  readonly fixed_panel_id?: string;
}

/** One protected radial distribution run. Branch circuits retain their own
 * protective contacts and fault duties. */
export interface DcDesignProtectedFeeder {
  readonly feeder_id: string;
  /** Installed supplying contact as labeled by the device publication. */
  readonly supply_contact?: 'line' | 'load';
  /** Exact accessible return near both single-pole protector terminals. */
  readonly return_tap_assumption_id?: string;
  readonly interlock?: {
    readonly component_id: string;
    readonly control_id: string;
    readonly assumption_id: string;
    readonly couplings: readonly { readonly output_id: string; readonly load_id: string }[];
  };
  readonly fixed_protector_id?: string;
  readonly fixed_cable_id?: string;
  readonly protection_design?: import('./installed-circuit.js').CircuitProtectionDesign;
  readonly standards_circuit_id?: string;
}

export interface DcDesignParallelFeeder {
  /** Main feeder or an explicit secondary distribution ID. */
  readonly feeder_id: string;
  /** Project-attested full load on any individual surviving conductor. */
  readonly assumption_id: string;
  /** Project order supplies the bounded candidate search order. */
  readonly alternatives: readonly ('single' | 'parallel')[];
  readonly positive_count: 1 | 2;
  readonly negative_count: 1 | 2;
  /** Exact fitted supply binding, selected by the designer. Equipment duties
   * are available in addition to the existing distribution feeders. */
  readonly equipment_binding?:
    'ac.inverter.dc' | 'ac.inverter.secondary.dc' | 'ac.combined.dc' | 'storage.dc';
  readonly shared_current?: ParallelSharingBasis;
  readonly simultaneous_fault?: SimultaneousDcFault;
}

export interface DcDesignLoad {
  readonly id: string;
  readonly voltage_v: number;
  readonly running_power_w: number;
  readonly branch_length_m: number;
  /** Exact branch within the design's standards plan. */
  readonly standards_circuit_id?: string;
  readonly protection_design?: import('./installed-circuit.js').CircuitProtectionDesign;
  /** A retained exact branch breaker selected by the project in v14. */
  readonly fixed_protector_id?: string;
  /** Exact published combination with the named installed feeder protector. */
  readonly tested_protection_combination?: {
    readonly feeder_id: string;
    readonly combination_id: string;
    readonly assumption_id: string;
    readonly arrangement_association?: import('./tested-dc-arrangement-association.js').InstalledDcArrangementAssociation;
  };
  readonly requires_isolation?: boolean;
}

export interface DcDesignOperatingCase {
  readonly id: string;
  readonly hours: number;
  readonly ac?: AcOperatingState;
  /** Internal operating window evidence, produced from the explicit occurrence inventory. */
  readonly scheduled_event?: {
    readonly load_id: string;
    readonly start_h: number;
    readonly duration_s: number;
    readonly status: import('./engineering-passport-contracts.js').PassportStatus;
    readonly overlapping_load_ids?: readonly string[];
    /** Actual start-to-start gap on the shared service path. */
    readonly minimum_start_interval_s?: number;
    readonly profile_hours?: number;
    readonly repeat_profile?: boolean;
  };
  /** Every named load operates concurrently for this interval. */
  readonly active_load_ids: readonly string[];
  /** External source availability for this case, in input watts. */
  readonly source_available_w?: number;
  /** Desired battery branch current when charging is available. */
  readonly requested_charge_a: number;
  /** Actual input availability for every additional source, including zero when off. */
  readonly additional_source_available_w?: Readonly<Record<string, number>>;
  /** Project-modeled fraction of array reference power available before clipping. */
  readonly solar_available_fraction?: number;
  /** Per-array resource fraction. A missing initial value remains unknown. */
  readonly solar_available_fractions?: Readonly<Record<string, number>>;
  readonly changes?: readonly DcDesignOperatingChange[];
  /** One-based string positions declared unavailable for normal operation. Fault
   * credit requires independent evaluated isolation. */
  readonly unavailable_strings?: readonly number[];
  /** Only these unavailable strings have an explicit open-device command. */
  readonly isolated_strings?: readonly number[];
}

export interface DcDesignOperatingChange {
  readonly offset_h: number;
  readonly ac?: AcOperatingState;
  readonly active_load_ids?: readonly string[];
  readonly source_available_w?: number;
  readonly additional_source_available_w?: Readonly<Record<string, number>>;
  readonly solar_available_fraction?: number;
  /** Per-array resource fraction. A missing initial value remains unknown. */
  readonly solar_available_fractions?: Readonly<Record<string, number>>;
  readonly requested_charge_a?: number;
  readonly charge_enabled?: boolean;
  readonly discharge_enabled?: boolean;
  readonly unavailable_strings?: readonly number[];
  readonly isolated_strings?: readonly number[];
}

export interface DcDesignCable {
  readonly id: string;
  readonly assembly_component_id?: string;
  readonly cable: Omit<ConductorLeg, 'length_m'>;
}

export interface DcDesignFixedEquipment {
  readonly component_id: string;
  readonly role: 'storage' | 'charging' | 'conversion';
  /** For conversion, fixes the converter for the group owning this load. */
  readonly load_id?: string;
  readonly source_id?: string;
  readonly assembly?: { readonly series_count: number; readonly parallel_count: number };
}

export interface DcDesignInstallationBasis {
  readonly assumption_id: string;
  readonly ambient_c: number;
  /** One-way routing before the producer places interrupting devices. */
  readonly feeder_length_m: number;
  readonly converter_lead_length_m: number;
  readonly source_lead_length_m: number;
  readonly maximum_drop_v: number;
  /** Project evidence that the complete listed operating cases bound this installed design. */
  readonly operating_case_limit?: {
    readonly kind: 'enforced_case_inventory';
    readonly assumption_id: string;
  };
  /** Explicit source-proximate fixture/mounting allowance. */
  readonly source_to_protector_length_m: number;
  /** This project premise covers simultaneous available feeds within all
   * eligible zones. A bound for one source alone is insufficient. */
  readonly combined_fault_basis_id?: string;
  readonly fault?: {
    readonly prospective_a: { readonly min: number; readonly max: number };
    readonly dc_time_constant_ms: number;
    readonly maximum_clearing_s: number;
  };
  readonly overload?: {
    readonly current_a: { readonly min: number; readonly max: number };
    readonly maximum_clearing_s: number;
  };
  /** This bounded steady-load contract requires explicit exclusion of startup
   * duty or a qualified proposed service event. */
  readonly storage_fault?: DcDesignFault;
  readonly combined_house_fault?: DcDesignFault;
  /** Group a converted domain by one of its downstream load requirements. */
  readonly converter_faults?: readonly {
    readonly load_id: string;
    readonly output: DcDesignFault;
  }[];
  readonly startup:
    | { readonly kind: 'no_additional_duty' }
    | { readonly kind: 'single_event'; readonly peak_a: number; readonly duration_s: number };
}

export interface DcDesignStorageAssemblyRequirements {
  readonly assumption_id: string;
  readonly maximum_units: number;
  readonly matching: 'required' | 'unestablished';
  readonly member_fault?: DcDesignFault;
  readonly string_fault?: DcDesignFault;
  readonly routing?: {
    readonly end_lead_length_m: number;
    readonly series_link_length_m: number;
    readonly maximum_string_drop_v: number;
  };
  /** Independently established upper share for each applicable number of in-service strings. */
  readonly sharing?: readonly {
    readonly available_strings: number;
    readonly maximum_charge_fraction: number;
    readonly maximum_discharge_fraction: number;
  }[];
}

export interface DcDesignMission {
  /** Exact chronological time required by the user, in hours. */
  readonly horizon_h: number;
  readonly repeat?: {
    /** Project evidence that the declared resource and load profile can recur. */
    readonly assumption_id: string;
    /** Maximum number of complete declared cycles to model for comparison. */
    readonly maximum_cycles: number;
    /** A finite mission may still qualify when the recurring profile depletes storage. */
    readonly sustainable_required: boolean;
  };
}

/** Input owns needs and project premises. There are no selected terminals,
 * conductor sizes, protective devices, internal IDs or completed routes. */
export interface DcFittedOperationBasis {
  readonly assumption_id: string;
  /** Selects the current fitted operating interpretation while preserving exact legacy replay. */
  readonly operating_model?: 'fitted-operating-model.v2' | 'fitted-operating-model.v3';
  /** Resistance of each fitted field contact under the declared routing and ambient. */
  readonly field_contacts: readonly {
    readonly mating_family: string;
    readonly material: string;
    readonly resistance_ohm: number;
  }[];
  readonly passive_contacts?: readonly {
    readonly component_id: string;
    readonly relationship_id: string;
    readonly resistance_ohm: number;
  }[];
  readonly dc_loads?: readonly {
    readonly load_id: string;
    readonly behaviour: 'constant_power' | 'constant_current';
    readonly voltage_v: { readonly min: number; readonly max: number };
  }[];
  /** Explicit real AC resistance, independent of the fitted impedance magnitude. */
  readonly ac_cables?: readonly {
    readonly cable_id: string;
    readonly real_resistance_ohm_per_m: number;
  }[];
  /** The active matched strings share the same loaded member-terminal voltage. */
  readonly matched_storage_voltage?: 'confirmed';
  /** Loaded generator-side voltage under the declared array resource model. */
  readonly pv_generation?: readonly {
    readonly array_id: string;
    readonly sending_voltage_v: number;
    readonly minimum_controller_voltage_v: number;
    readonly maximum_controller_voltage_v: number;
  }[];
  /** Absolute offsets within the first declared profile. Repeating the
   * profile repeats the explicit occurrence inventory. */
  readonly scheduled_ac_events?: readonly {
    readonly load_id: string;
    readonly at_h: number;
  }[];
}

export interface DcDesignInput {
  readonly dispatch_diagnostic_basis?: 'dc-dispatch-diagnostics.v1';
  readonly published_rating_basis?:
    'published-rating-applicability.v1' | 'published-rating-applicability.v2';
  readonly functional_rating_duty?: NonNullable<
    import('./engineering-functions.js').FunctionalEngineeringContext['duty_binding']
  >;
  readonly port_constraint_interpretation?: 'logical-port-recommendations.v1';
  readonly installation_alternatives?: readonly import('./practical-installation-contracts.js').ProposedInstallation[];
  /** Internal search selection. The design input schema admits alternatives only. */
  readonly active_installation?: import('./practical-installation-contracts.js').ProposedInstallation;
  readonly automatic_ac_fault_basis?: import('./ac-fault-contracts.js').AcAutomaticFaultBasis;
  readonly automatic_dc_fault_basis?: import('./dc-fault-contracts.js').AutomaticDcFaultBasis;
  readonly standards_plan?: import('./standards-policy.js').StandardsPlan;
  readonly schema_version:
    | 'dc-system-design.v1'
    | 'dc-system-design.v2'
    | 'dc-system-design.v3'
    | 'dc-system-design.v4'
    | 'dc-system-design.v5'
    | 'dc-system-design.v6'
    | 'dc-system-design.v7'
    | 'dc-system-design.v8'
    | 'dc-system-design.v9'
    | 'dc-system-design.v10'
    | 'dc-system-design.v11'
    | 'dc-system-design.v12'
    | 'dc-system-design.v13'
    | 'dc-system-design.v14'
    | 'dc-system-design.v15'
    | 'dc-system-design.v16'
    | 'dc-system-design.v17'
    | 'dc-system-design.v18'
    | 'dc-system-design.v19'
    | 'dc-system-design.v20'
    | 'dc-system-design.v21';
  readonly fitted_operation?: DcFittedOperationBasis;
  readonly mission?: DcDesignMission;
  readonly ac?: AcDesignRequirements;
  readonly id: string;
  readonly loads: readonly DcDesignLoad[];
  readonly house_voltages_v: readonly number[];
  readonly operating_cases: readonly DcDesignOperatingCase[];
  readonly storage: {
    readonly port_voltage_basis?: typeof pureSeriesPortVoltageBasis;
    /** Independently established storage-terminal energy for the declared
     * mission, additional to its existing mandatory absolute reserve. */
    readonly reserve_margin?: {
      readonly version: 'storage-reserve-margin.v1';
      readonly assumption_id: string;
      readonly required_above_reserve_wh: number;
      readonly preference: import('./operating-headroom.js').DesignCapacityMargin;
    };
    readonly minimum_nominal_energy_wh: number;
    readonly initial_soc: number;
    readonly minimum_soc: number;
    readonly maximum_soc: number;
    readonly acceptance?: readonly {
      readonly lower_soc: number;
      readonly upper_soc: number;
      readonly max_current_a: number;
    }[];
    readonly usable_fraction: number;
    readonly charge_efficiency: number;
    readonly discharge_efficiency: number;
    readonly assembly?: DcDesignStorageAssemblyRequirements;
    /** Project operating envelope for the modeled battery, with independent
     * source publication required for applicable temperature/current. */
    readonly operation?: {
      readonly cell_temperature_c?: number;
      readonly charge_enabled: boolean;
      readonly discharge_enabled: boolean;
      /** Independent report for all active members during the declared operation. */
      readonly bms_discharge_permission?: 'confirmed' | 'inhibited';
      readonly member_discharge_observations?: AcStartupStoragePoint['member_discharge_observations'];
    };
  };
  readonly source?: DcDesignSource;
  /** Listed order is the proposed controller's dispatch priority after the primary source. */
  readonly additional_sources?: readonly DcDesignSource[];
  readonly solar?: DcDesignSolar;
  readonly solar_groups?: readonly DcDesignSolar[];
  /** Radial house-voltage secondary groups. Each load has one upstream feeder. */
  readonly distribution_groups?: readonly DcDesignDistributionGroup[];
  readonly parallel_feeders?: readonly DcDesignParallelFeeder[];
  readonly protected_feeders?: readonly DcDesignProtectedFeeder[];
  readonly charging_control?: Omit<ChargingControlPlan, 'bank_id' | 'intervals' | 'sources'> & {
    readonly configured_chemistry?: SupportedBatteryChemistry;
    readonly reverse_current_blocking: 'confirmed' | 'unresolved';
    readonly equalization: boolean;
    readonly temperature_compensation: boolean;
  };
  /** Maximum evaluated complete combinations for each voltage candidate. */
  readonly max_design_attempts?: number;
  readonly fixed_equipment: readonly DcDesignFixedEquipment[];
  readonly assumptions: readonly PassportAssumption[];
  readonly installation: DcDesignInstallationBasis;
  readonly cables: readonly DcDesignCable[];
  readonly catalog: readonly ComponentLibraryRecord[];
  readonly preference: PreferenceProfile;
  readonly recommendation_context: RecommendationContext;
}

export const isInstalledDesign = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v3' ||
  input.schema_version === 'dc-system-design.v4' ||
  usesExactPv(input);

export const usesExactPv = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v5' ||
  input.schema_version === 'dc-system-design.v6' ||
  usesCurrentAc(input) ||
  usesMissionDesign(input);

export const usesCurrentAc = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v7' ||
  (usesMissionDesign(input) && input.ac !== undefined);

export const usesMissionDesign = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v8' || usesProjectedMission(input);

export const usesExpandedFit = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v10' ||
  input.schema_version === 'dc-system-design.v11' ||
  usesAutomaticDcFaults(input) ||
  usesBroaderAc(input) ||
  usesFittedOperation(input);

export const usesCompletedPracticalAc = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v21';

export const usesPracticalAc = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v20' || usesCompletedPracticalAc(input);

export const usesCompleteAcFaults = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v19' || usesPracticalAc(input);
export const usesAutomaticAcFaults = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v18' || usesCompleteAcFaults(input);
export const usesExactBroaderAc = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v17' || usesAutomaticAcFaults(input);
export const usesBroaderAc = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v16' || usesExactBroaderAc(input);
export const usesPhysicalDcFaultSites = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v15' ||
  (usesBroaderAc(input) && usesPhysicalDcFaultGeometry(input.automatic_dc_fault_basis));

export const usesReconciledProtectionEvidence = (input: DcDesignInput) =>
  input.standards_plan?.version === 'electrical-standards-plan.v2' ||
  input.automatic_dc_fault_basis?.version === 'automatic-dc-fault-basis.v4' ||
  input.ac?.protection_selectivity?.version === 'ac-protection-selectivity.v2' ||
  input.storage.reserve_margin !== undefined ||
  input.cables.some(({ cable }) => cable.thermal?.ampacity_correction !== undefined) ||
  hasCurrentTimeCurrentPublications(input.catalog);

export const usesProtectionCoordination = (input: DcDesignInput) =>
  input.standards_plan !== undefined ||
  input.automatic_dc_fault_basis?.version === 'automatic-dc-fault-basis.v3' ||
  input.ac?.protection_selectivity !== undefined ||
  input.ac?.fixed_protection !== undefined ||
  input.loads.some((load) => load.protection_design !== undefined) ||
  input.catalog.some(
    (product) =>
      product.circuit_protection &&
      product.circuit_protection.kind !== 'fuse_holder' &&
      product.circuit_protection.applications.some(
        (app) => app.time_current !== undefined || app.ride_through?.service_curve !== undefined,
      ),
  );

export const usesAutomaticDcFaults = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v14' || usesPhysicalDcFaultSites(input);

export const usesCompleteFittedProof = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v13' ||
  usesBroaderAc(input) ||
  (usesAutomaticDcFaults(input) && input.fitted_operation !== undefined);

export const usesFittedOperation = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v12' || usesCompleteFittedProof(input);

export const usesProjectedMission = (input: DcDesignInput) =>
  input.schema_version === 'dc-system-design.v9' || usesExpandedFit(input);

export const solarRequirements = (input: DcDesignInput) =>
  input.solar_groups ?? (input.solar ? [input.solar] : []);

export const solarRequirement = (input: DcDesignInput, sourceId: string) =>
  input.solar_groups?.find(({ id }) => id === sourceId) ??
  (input.solar?.id === sourceId ? input.solar : undefined);

export interface DcDemandCase {
  readonly id: string;
  readonly hours: number;
  readonly active_load_ids: readonly string[];
  readonly load_bus_w: number;
  readonly ac?: AcOperatingFlow;
  readonly served_load_bus_w?: number;
  readonly unserved_load_wh?: number;
  readonly source_available_w: number;
  readonly requested_charge_a: number;
  readonly charge_output_w: number;
  readonly charger_input_w: number;
  readonly battery_current_a: number;
  readonly source_dispatch?: readonly DcDesignSourceDispatch[];
  readonly interval_id?: string;
  readonly start_h?: number;
  readonly end_h?: number;
}

export interface DcDesignSourceDispatch {
  readonly source_id: string;
  readonly available_input_w: number;
  readonly available_output_w: number;
  readonly delivered_input_w: number;
  readonly delivered_output_w: number;
  readonly conversion_loss_w: number;
  /** Resource-side input and pre-conversion fitted loss under the operating contract. */
  readonly fitted_source_input_w?: number;
  readonly fitted_source_loss_w?: number;
  readonly curtailed_output_w: number;
  /** The production premise and device clipping stay visible before dispatch. */
  readonly resource_input_w?: number;
  readonly clipped_input_w?: number;
}
