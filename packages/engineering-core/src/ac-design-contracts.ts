import type { DcDesignFault } from './dc-system-design-contracts.js';
import type { ComponentLibraryRange } from './component-library.js';
import type { ConductorLeg, Termination } from './installed-circuit.js';
import type { ServiceTransientLimit } from './circuit-sizing.js';

export interface AcContinuousRating {
  readonly real_w: number;
  readonly apparent_va: number;
  readonly rms_a: number;
}

export interface AcServiceRating extends AcContinuousRating {
  readonly duration_s: number;
  readonly minimum_repeat_interval_s: number;
}

export interface AcFaultBasis {
  readonly assumption_id: string;
  readonly prospective_a: ComponentLibraryRange;
  readonly working_voltage_v: ComponentLibraryRange;
  readonly power_factor: number;
  readonly maximum_clearing_s: number;
  /** Project-established maximum let-through for the source-side
   * exposure up to the first fitted protector. */
  readonly upstream_protection?: {
    readonly maximum_clearing_s: number;
    readonly maximum_a2s: number;
  };
}

export type AcLoadConnection = 'l1_neutral' | 'l2_neutral' | 'l1_l2';
export type FittedAcConductor = 'ac_line' | 'ac_line_2' | 'ac_neutral' | 'protective_earth';

export interface AcSplitPhaseSupply {
  readonly connection: 'split_phase' | 'l1_only';
  readonly phase_angle_degrees?: number;
  readonly line_to_line_v?: ComponentLibraryRange;
  readonly l1_a: number;
  readonly l2_a?: number;
  readonly neutral_a: number;
}

export interface AcPairOperatingApplication {
  readonly connection: AcLoadConnection;
  readonly voltage_v: ComponentLibraryRange;
  readonly frequency_hz: ComponentLibraryRange;
}

export interface AcConnectionSelection {
  readonly allowed: readonly AcLoadConnection[];
  readonly fixed?: AcLoadConnection;
}

export interface AcPhaseCurrentLimits {
  readonly l1_a: number;
  readonly l2_a: number;
  readonly neutral_a: number;
}

export interface AcSplitPhasePassThrough {
  readonly external_sources: readonly ('shore' | 'generator')[];
  readonly service: 'split_phase' | 'split_phase_or_l1';
  readonly inverter_isolation?: readonly {
    readonly mode: 'shore' | 'generator';
    readonly configuration_id: string;
    readonly inversion_path_id: string;
    readonly separation: 'physical_open_inverter_output';
  }[];
  /** Ratings at three distinct physical boundaries. Aggregate real and
   * apparent limits remain on the existing input, transfer and output ratings. */
  readonly input: AcPhaseCurrentLimits;
  readonly bypass: AcPhaseCurrentLimits;
  readonly output: AcPhaseCurrentLimits;
}

export interface AcSplitPhaseEquipment {
  /** Owns exact physical points on each published port, not inferred from
   * the generic ac_line function or from nominal voltage. */
  readonly terminals: Readonly<
    Record<string, Partial<Readonly<Record<FittedAcConductor, string>>>>
  >;
  readonly supply?: AcSplitPhaseSupply;
  readonly common_trip?: readonly [string, string];
  readonly passthrough?: AcSplitPhasePassThrough;
  readonly timed_inversion?: AcPhaseCurrentLimits & {
    readonly duration_s: number;
    readonly minimum_repeat_interval_s: number;
  };
  /** Ordinary operating voltage across the declared pair, scoped independently of insulation and fault ratings. */
  readonly port_operating_applications?: Readonly<
    Record<string, readonly AcPairOperatingApplication[]>
  >;
  readonly contact_operating_applications?: Readonly<
    Record<string, readonly AcPairOperatingApplication[]>
  >;
  readonly line_2_residual?: AcEquipmentProfile['residual'];
  readonly residual?: {
    readonly sensing: 'differential_two_lines' | 'differential_two_lines_neutral';
    readonly conductor_points: readonly string[];
    readonly relationship_ids: readonly string[];
    readonly test_waveform: 'sinusoidal_ac';
    readonly test_current_ma: ComponentLibraryRange;
    readonly maximum_trip_current_ma: number;
    readonly maximum_trip_s: number;
    readonly voltage_v: ComponentLibraryRange;
    readonly frequency_hz: ComponentLibraryRange;
    readonly continuous_a: number;
    readonly continuous_conditions?: import('./published-rating-applicability.js').PublishedAmbientConditions;
  };
}

/** A transient has its own source and load-pair applicability. In the bounded
 * assist mode the source uses its unchanged line caps, and charging has
 * already been disabled before the occurrence. */
export interface AcTimedSplitAssist {
  readonly source: 'shore' | 'generator';
  readonly load_connections: readonly AcLoadConnection[];
  readonly duration_s: number;
  readonly minimum_repeat_interval_s: number;
  readonly external_response: 'continuous_source_envelope';
  readonly charger_response: 'already_disabled';
}

export interface AcTimedCoordination {
  readonly load_connections: readonly AcLoadConnection[];
  readonly duration_s: number;
  readonly minimum_repeat_interval_s: number;
  readonly maximum_group_w: number;
  readonly maximum_group_va: number;
}

export interface AcFaultBlockingConditions {
  readonly power_factor: ComponentLibraryRange;
  readonly dynamics: NonNullable<import('./ac-fault-contracts.js').AcProspectiveFault['dynamics']>;
}

export interface AcPowerAssistPublication {
  readonly mode_id: string;
  readonly external_sources: readonly ('shore' | 'generator')[];
  readonly input_voltage_v: ComponentLibraryRange;
  readonly input_frequency_hz: ComponentLibraryRange;
  readonly synchronization: 'tracks_selected_external_source';
  readonly export_control: 'prevents_reverse_power';
  readonly charging_response: 'reduce_then_restore';
  readonly timed_split_phase?: AcTimedSplitAssist;
  readonly external_input: AcContinuousRating;
  readonly supplement: AcContinuousRating;
  readonly combined_output: AcContinuousRating;
  readonly split_phase?: {
    readonly external_input: AcPhaseCurrentLimits;
    readonly supplement: AcPhaseCurrentLimits;
    readonly combined_output: AcPhaseCurrentLimits;
  };
  readonly injection?: {
    readonly relationship: 'in_phase_current_at_output_terminals';
    readonly inverter_path_id: string;
    readonly charger_path_id: string;
    readonly bypass_path_id: string;
    readonly output_voltage_v: ComponentLibraryRange;
  };
  readonly input_fault_isolation?: {
    readonly response: 'blocks_output_fault_current_at_input';
    readonly bypass_path_id: string;
    readonly relationship_ids: readonly [string, string] | readonly [string, string, string];
    readonly voltage_v: ComponentLibraryRange;
    readonly frequency_hz: ComponentLibraryRange;
    readonly input_prospective_a: ComponentLibraryRange;
    readonly output_prospective_a: ComponentLibraryRange;
    readonly maximum_clearing_s: number;
    readonly input_fault_conditions?: AcFaultBlockingConditions;
    readonly output_fault_conditions?: AcFaultBlockingConditions;
  };
}

export interface AcSupplyPremise extends AcContinuousRating {
  readonly assumption_id: string;
  readonly voltage_v: ComponentLibraryRange;
  readonly frequency_hz: ComponentLibraryRange;
  readonly waveform: 'sinusoidal';
  readonly fault?: AcFaultBasis;
  readonly timed?: AcServiceRating;
  readonly bonding?: 'bonded' | 'floating';
  readonly split_phase?: AcSplitPhaseSupply;
  readonly line_2_fault?: AcFaultBasis;
  readonly line_to_line_fault?: AcFaultBasis;
}

export type AcSourceMode = 'shore' | 'generator' | 'inverter' | 'off';
type PoweredAcMode = Exclude<AcSourceMode, 'off'>;

export interface AcTransitionRequirement {
  readonly id: string;
  readonly assumption_id: string;
  readonly from: PoweredAcMode;
  readonly to: PoweredAcMode;
  readonly activation: 'scheduled' | 'automatic_on_source_loss';
  readonly automatic_operation?: AcAutomaticFallbackAuthority;
  readonly load_ids: readonly string[];
  readonly required: boolean;
}

export interface AcTransitionPublication {
  readonly from: PoweredAcMode;
  readonly to: PoweredAcMode;
  readonly activation: AcTransitionRequirement['activation'];
  readonly from_configuration: string;
  readonly to_configuration: string;
  readonly switching: 'break_before_make';
  readonly maximum_interruption_ms: number;
  readonly automatic_control?: {
    readonly trigger: 'selected_external_source_lost';
    readonly open_configuration: string;
    readonly inversion_path_id: string;
    readonly inverter_separation: 'physical_open_inverter_output';
    readonly readiness: 'battery_and_inverter_ready';
    readonly restoration: 'explicit_selection';
  };
}

export interface AcAutomaticFallbackAuthority {
  /** The project may account for a conservative full interruption up to this witnessed bound. */
  readonly maximum_interruption_ms: number;
  readonly readiness: 'battery_and_inverter_ready';
  readonly restoration: 'explicit_selection';
}

export interface AcAutomaticFallbackOccurrence {
  readonly transition_id: string;
  readonly phase: 'interruption' | 'inverter';
  readonly triggered_h: number;
  readonly interruption_ms: number;
  readonly prior_available_sources: readonly ('shore' | 'generator')[];
}

export type AcArrangement = 'combined' | 'separate';
export interface AcCoordinationRequirement {
  readonly assumption_id: string;
  readonly configuration_id: string;
  readonly arrangement: 'opposed_split_phase' | 'same_phase_parallel';
  readonly communication_component_id: string;
  readonly primary: { readonly component_id?: string; readonly firmware_id: string };
  readonly secondary: { readonly component_id?: string; readonly firmware_id: string };
}

export interface AcCoordinationPublication {
  readonly configuration_id: string;
  readonly arrangement: AcCoordinationRequirement['arrangement'];
  readonly role: 'primary' | 'secondary';
  readonly timed?: AcTimedCoordination;
  readonly compatible_peer_component_ids: readonly string[];
  readonly firmware_ids: readonly string[];
  readonly communication_component_id: string;
  readonly communication_point_id: string;
  readonly communication_accessory_point_id: string;
  readonly phase_degrees: 0 | 180;
  readonly synchronized_operation: 'requires_communication';
  readonly unavailable_peer_response: 'no_qualified_group_service';
  readonly maximum_group_w: number;
  readonly maximum_group_va: number;
  /** If applicable, an exact controlled share at the common load-side point.
   * Fault-current contributions always retain independent authority. */
  readonly common_output_fraction?: number;
  readonly common_output_voltage_v?: number;
}

export interface AcOperatingState {
  readonly coordination?: {
    readonly communication: 'available' | 'unavailable';
    readonly primary: 'available' | 'unavailable';
    readonly secondary: 'available' | 'unavailable';
  };
  readonly source: AcSourceMode;
  /** When supplied, independently declares which external sources remain
   * available. Selection alone cannot override an explicit loss. */
  readonly available_sources?: readonly ('shore' | 'generator')[];
  readonly automatic_fallback?: AcAutomaticFallbackOccurrence;
  readonly active_load_ids: readonly string[];
  readonly charge_enabled: boolean;
  readonly startup_load_id?: string;
}
export interface AcLoadRequirement {
  readonly id: string;
  readonly maximum_interruption_ms?: number;
  readonly running_w: number;
  /** Independently declared steady load behavior across its applicable receiving range. */
  readonly steady_power_model?: 'constant_real_power';
  readonly power_factor?: number;
  readonly lead_length_m: number;
  readonly connection?: AcConnectionSelection;
  readonly linear_current?: 'sinusoidal_in_phase_with_voltage';
  readonly operating_voltage_v?: ComponentLibraryRange;
  readonly operating_frequency_hz?: ComponentLibraryRange;
  readonly startup?:
    | { readonly kind: 'steady_only' }
    | {
        readonly kind: 'event';
        readonly real_w: number;
        readonly apparent_va: number;
        readonly duration_s: number;
        readonly minimum_repeat_interval_s?: number;
        readonly dc_supply?: {
          readonly assumption_id: string;
          readonly contribution: 'battery_only' | 'source_assistance_unestablished';
          /** Independent transient sharing bound for the declared available strings. */
          readonly current_sharing?: {
            readonly available_strings: number;
            readonly maximum_string_fraction: number;
          };
          /** Constant-power direct DC loads declare their receiving range during this event. */
          readonly dc_load_voltage_v?: Readonly<Record<string, ComponentLibraryRange>>;
          /** A service envelope has no scheduled occurrence count. */
          readonly accounting: 'envelope_only';
        };
      };
}
export type AcEquipmentRole =
  | 'shore'
  | 'generator'
  | 'selector'
  | 'transfer'
  | 'combined'
  | 'inverter'
  | 'charger'
  | 'panel'
  | 'outlet'
  | 'protection';

export interface AcDesignRequirements {
  readonly phases: 1;
  readonly voltage_v: number;
  readonly frequency_hz: number;
  readonly waveform: 'sinusoidal';
  readonly split_phase?: {
    readonly assumption_id: string;
    readonly line_to_line_v: number;
    readonly charger_connection?: AcConnectionSelection;
    readonly inverter_line_2_fault?: AcFaultBasis;
    readonly inverter_line_to_line_fault?: AcFaultBasis;
  };
  readonly power_assist?: {
    readonly assumption_id: string;
    readonly mode_id: string;
    /** Independently applicable downstream study for the synchronized mode. */
    readonly combined_fault?: AcFaultBasis;
  };
  readonly loads: readonly AcLoadRequirement[];
  readonly coordinated_inverters?: AcCoordinationRequirement;
  readonly transitions?: readonly AcTransitionRequirement[];
  /** A missing source premise is an open engineering input for that mode. */
  readonly sources: Readonly<Partial<Record<'shore' | 'generator', AcSupplyPremise>>>;
  readonly arrangements?: readonly AcArrangement[];
  /** Explicit physical conversion inventory on mission designs. Omitted by E5 artifacts. */
  readonly conversion?: { readonly inverter: boolean; readonly charger: boolean };
  readonly fixed_equipment?: Partial<Readonly<Record<AcEquipmentRole, string>>>;
  /** Retained devices keyed by their exact fitted protective instance. */
  readonly fixed_protection?: Readonly<Record<string, string>>;
  /** Circuit identity in the selected standards plan and its exact fitted cut. */
  readonly standards_circuits?: readonly {
    readonly circuit_id: string;
    readonly protection_instance_id: string;
    readonly scope: 'branch' | 'feeder' | 'shore' | 'generator_output';
  }[];
  readonly protection_selectivity?: {
    readonly version:
      | 'ac-protection-selectivity.v1'
      | 'ac-protection-selectivity.v2'
      | 'ac-protection-selectivity.v3';
    readonly assumption_id: string;
    readonly kind: 'required' | 'advisory';
  };
  readonly autonomous_required: boolean;
  readonly maximum_input_a: number;
  readonly maximum_charging_a: number;
  readonly inverter_fault?: AcFaultBasis;
  readonly charger_dc_fault?: DcDesignFault;
  readonly installation: {
    readonly assumption_id: string;
    readonly ambient_c: number;
    readonly source_lead_m: number;
    readonly equipment_lead_m: number;
    readonly feeder_m: number;
    readonly source_to_protector_m: number;
    readonly maximum_drop_v: number;
    readonly bonding: 'one_active_bond' | 'unresolved';
    readonly branch_residual_protection: 'required' | 'not_required' | 'unresolved';
    readonly residual_limit_ma?: number;
    readonly residual_trip?: {
      readonly waveform: 'sinusoidal_ac';
      readonly test_current_ma: ComponentLibraryRange;
      readonly maximum_trip_s: number;
    };
    readonly external_grounding: 'within_declared_source_basis' | 'unresolved';
    /** Reserved usable bounding box per role, in fixed installed orientation.
     * Larger mounting and service-clearance envelopes are separate premises. */
    readonly equipment_extent_mm?: Readonly<
      Partial<
        Record<AcEquipmentRole, { readonly x: number; readonly y: number; readonly z: number }>
      >
    >;
  };
}

export interface AcInversionRating extends AcContinuousRating {
  readonly path_id: string;
  readonly dc_voltage_v: ComponentLibraryRange;
  readonly maximum_dc_a: number;
  readonly efficiency: number;
  readonly timed?: AcServiceRating;
  /** Regulated output envelope over the declared steady and supported timed duty. */
  readonly output_voltage_v?: ComponentLibraryRange;
  readonly output_frequency_hz?: ComponentLibraryRange;
  readonly timed_dc?: {
    readonly voltage_v: ComponentLibraryRange;
    readonly minimum_efficiency: number;
    readonly maximum_input_a: number;
  };
}
export interface AcChargingRating {
  readonly path_id: string;
  readonly input: AcContinuousRating;
  readonly input_voltage_v?: ComponentLibraryRange;
  readonly input_frequency_hz?: ComponentLibraryRange;
  readonly input_power_factor: number;
  /** Exact applications of this charging path at its fitted input port.
   * The waveform declaration is independent of a numeric power factor. */
  readonly input_connections?: readonly AcLoadConnection[];
  readonly linear_input_current?: 'sinusoidal_in_phase_with_voltage';
  readonly dc_voltage_v: ComponentLibraryRange;
  readonly maximum_output_a: number;
  readonly maximum_output_w: number;
  readonly efficiency: number;
  readonly regulation: {
    readonly voltage_target_v: number;
    readonly stage: 'bulk' | 'absorption' | 'float';
    readonly reverse_current_blocking: 'confirmed' | 'unresolved';
  };
  readonly shared_input_response?: 'reduce_charge';
}
export interface AcTransferRating extends AcContinuousRating {
  readonly input_voltage_v?: ComponentLibraryRange;
  readonly input_frequency_hz?: ComponentLibraryRange;
  readonly timed?: AcServiceRating;
}

/** Source-owned executable adjunct. Port/relationship/switch IDs refer to
 * the same record's existing canonical inventories. */
export interface AcEquipmentProfile {
  readonly role: AcEquipmentRole;
  readonly source_ref_ids: readonly string[];
  readonly phases: 1;
  readonly voltage_v: ComponentLibraryRange;
  readonly frequency_hz: ComponentLibraryRange;
  readonly waveform: 'sinusoidal';
  /** Omission is available only on the current exact-source service contract.
   * Installed conductor and protection ambient premises remain independent. */
  readonly ambient_c?: ComponentLibraryRange;
  readonly rating_environment_basis?: 'published-ac-service-environment.v1';
  readonly split_phase?: AcSplitPhaseEquipment;
  readonly power_assist?: AcPowerAssistPublication;
  readonly ports: Readonly<Record<string, string>>;
  readonly continuous: AcContinuousRating;
  readonly inversion?: AcInversionRating;
  readonly inverter_coordination?: readonly AcCoordinationPublication[];
  readonly charging?: AcChargingRating;
  readonly passthrough?: AcTransferRating & { readonly path_id: string };
  readonly shared_input?: AcContinuousRating;
  /** Keys name static project modes. Existing switch configurations own the
   * conductive relationships, including neutral and bond relay contacts. */
  readonly mode_configurations?: Readonly<Record<string, string>>;
  readonly transition_service?: readonly AcTransitionPublication[];
  /** Exact conductive relationship joining source neutral to PE, when present. */
  readonly bond_relationship_id?: string;
  readonly switched_neutral?: boolean;
  readonly reverse_feed_isolation?: 'confirmed';
  readonly additional_conditions?: readonly string[];
  readonly contact_operating_ranges?: Readonly<
    Record<
      string,
      {
        readonly voltage_v: ComponentLibraryRange;
        readonly frequency_hz: ComponentLibraryRange;
        readonly continuous_a: number;
        readonly service_transient?: ServiceTransientLimit;
        readonly additional_conditions?: readonly string[];
        readonly attribute_conditions?: Readonly<
          Partial<
            Record<
              'continuous_a' | 'service_transient',
              import('./published-rating-applicability.js').PublishedAmbientConditions
            >
          >
        >;
      }
    >
  >;
  readonly residual?: {
    readonly protective_function: 'residual_current';
    readonly relationship_id: string;
    readonly source_ref_ids: readonly string[];
    readonly maximum_trip_current_ma: number;
    readonly application?: {
      readonly sensing: 'differential_line_neutral';
      readonly line_point_id: string;
      readonly neutral_point_id: string;
      readonly neutral_relationship_id: string;
      readonly voltage_v: ComponentLibraryRange;
      readonly frequency_hz: ComponentLibraryRange;
      readonly continuous_a: number;
      readonly continuous_conditions?: import('./published-rating-applicability.js').PublishedAmbientConditions;
      readonly test_waveform: 'sinusoidal_ac';
      readonly test_current_ma: ComponentLibraryRange;
      readonly maximum_trip_s: number;
      readonly additional_conditions?: readonly string[];
    };
  };
}

/** Publication for the exact physical battery member and its BMS under load. */
interface BatteryDischargeRating {
  /** The admission contract selects fitted port constraints independently of native service. */
  readonly fitted_limit_version?: 'battery-discharge-fitted-limits.v1';
  readonly port_id: string;
  readonly source_ref_ids: readonly string[];
  readonly terminal_voltage_v: ComponentLibraryRange;
  readonly bms: 'permits_discharge' | 'interrupts' | 'requires_observed_permission';
  readonly continuous_a: number;
  readonly timed?: ServiceTransientLimit;
  readonly additional_conditions?: readonly string[];
}

/** Earlier admitted service always carried both conditions. Keep that source
 * contract distinct from ratings whose publications may leave them unstated. */
export type BatteryDischargeService = BatteryDischargeRating &
  (
    | {
        readonly condition_basis?: never;
        readonly cell_temperature_c: ComponentLibraryRange;
        readonly soc: ComponentLibraryRange;
      }
    | {
        readonly condition_basis: 'published-operating-conditions.v1';
        readonly fitted_limit_version: 'battery-discharge-fitted-limits.v1';
        readonly cell_temperature_c?: ComponentLibraryRange;
        readonly soc?: ComponentLibraryRange;
      }
  );

export interface AcStartupStoragePoint {
  readonly starting_wh: number;
  readonly ending_wh: number;
  readonly accessible_capacity_wh: number;
  readonly reserve_wh: number;
  readonly discharge_efficiency: number;
  readonly cell_temperature_c?: number;
  /** Project observation for every active member in the exact startup assembly. */
  readonly bms_discharge_permission?: 'confirmed' | 'inhibited';
  /** Exact fitted observations for the declared occurrence. The aggregate
   * historical battery indication cannot identify an active member or event. */
  readonly member_discharge_observations?: readonly {
    readonly assumption_id: string;
    readonly bank_binding_id: string;
    readonly instance_id: string;
    readonly port_id: string;
    readonly load_id: string;
    readonly start_h?: number;
    readonly duration_s: number;
    readonly minimum_repeat_interval_s: number;
    readonly source: AcOperatingState['source'];
    readonly permission: 'confirmed' | 'inhibited';
  }[];
}

export interface AcSplitPhaseFlow {
  readonly nominal_l1_a: number;
  readonly nominal_l2_a: number;
  readonly nominal_neutral_a: number | null;
  readonly l1_a: ComponentLibraryRange;
  readonly l2_a: ComponentLibraryRange;
  readonly neutral_upper_a: number;
  readonly charger?: {
    readonly connection: AcLoadConnection;
    readonly input_w: number;
    readonly input_va: number;
    readonly input_a: ComponentLibraryRange;
    readonly receiving_v: ComponentLibraryRange;
  };
}
export interface AcAssistElectricalPoint {
  readonly output_v: number;
  readonly bypass_a: number;
  readonly charger_a: number;
  readonly supplement_a: number;
  readonly output_a: number;
  readonly output_w: number;
  readonly input_loss_w: number;
  readonly bypass_loss_w: number;
}

export interface AcAssistFlow {
  readonly electrical_point?: AcAssistElectricalPoint;
  readonly split_lines?: readonly {
    readonly line: 'l1' | 'l2';
    readonly external_a: number;
    readonly bypass_a: number;
    readonly output_a: number;
    readonly supplemental_a: number;
    readonly output_v: number;
  }[];
  readonly available_external_service_w: number;
  readonly external_service_w: number;
  readonly external_route_loss_w: number;
  readonly service_route_loss_w: number;
  readonly inverter_output_w: number;
  readonly receiving_input_v: number;
  readonly external_input_a: number;
  readonly state: 'charging_or_passthrough' | 'supplementing';
}
export interface AcCoordinatedInverterFlow {
  readonly equipment_id: 'ac.inverter' | 'ac.inverter.secondary';
  readonly ac_output_w: number;
  readonly ac_output_va: number;
  readonly ac_output_a: number;
  readonly dc_input_w: number;
  readonly conversion_loss_w: number;
}
export interface AcOperatingFlow {
  readonly coordinated_inverters?: readonly AcCoordinatedInverterFlow[];
  readonly split_phase?: AcSplitPhaseFlow;
  readonly power_assist?: AcAssistFlow;
  readonly requested_w: number;
  readonly requested_va: number;
  readonly rms_voltage_v: number;
  readonly load_a: number;
  readonly delivered_w: number;
  readonly unserved_wh: number;
  readonly automatic_interruption?: {
    readonly requested_wh: number;
    readonly interrupted_h: number;
    readonly triggered_h: number;
  };
  readonly inverter_input_w: number;
  readonly inverter_input_a: number;
  readonly delivered_inverter_input_w: number;
  readonly inverter_loss_w: number;
  readonly available_charger_input_w: number;
  readonly available_charger_output_w: number;
  readonly charger_input_w: number;
  readonly charger_input_va: number;
  readonly charger_output_w: number;
  readonly charger_loss_w: number;
  readonly external_input_w: number;
  readonly external_input_va: number;
  readonly external_input_a: number;
}

export interface FittedAcCoordinationLink {
  readonly equipment_id: string;
  readonly connections: readonly {
    readonly inverter_instance_id: string;
    readonly inverter_point_id: string;
    readonly accessory_point_id: string;
  }[];
}

export interface FittedAcEquipment {
  readonly instance_id: string;
  readonly component_id: string;
}
export interface FittedAcLead {
  readonly id: string;
  readonly cable_id: string;
  readonly conductor: FittedAcConductor;
  readonly from: Termination;
  readonly to: Termination;
  readonly leg: ConductorLeg;
}
export interface InstalledAcSystem {
  readonly version:
    | 'installed-ac-system.v1'
    | 'installed-ac-system.v2'
    | 'installed-ac-system.v3'
    | 'installed-ac-system.v4'
    | 'installed-ac-system.v5'
    | 'installed-ac-system.v6'
    | 'installed-ac-system.v7'
    | 'installed-ac-system.v8'
    | 'installed-ac-system.v9';
  readonly automatic_faults?: import('./ac-fault-contracts.js').InstalledAutomaticAcFaults;
  readonly phase_assignments?: Readonly<Record<string, AcLoadConnection>>;
  readonly charger_assignment?: AcLoadConnection;
  readonly coordination_link?: FittedAcCoordinationLink;
  readonly arrangement: AcArrangement;
  readonly requirements: AcDesignRequirements;
  readonly equipment: readonly FittedAcEquipment[];
  readonly leads: readonly FittedAcLead[];
  readonly points: readonly AcOperatingState[];
  readonly point: AcOperatingState;
  readonly flow: AcOperatingFlow;
  readonly hours: number;
  readonly startup_storage?: AcStartupStoragePoint;
  readonly fitted_operating?: {
    readonly version:
      | 'fitted-ac-operating.v1'
      | 'fitted-ac-operating.v2'
      | 'fitted-ac-operating.v3'
      | 'fitted-ac-operating.v4';
    readonly basis: import('./dc-system-design-contracts.js').DcFittedOperationBasis;
    readonly scheduled_event?: NonNullable<
      import('./dc-system-design-contracts.js').DcDesignOperatingCase['scheduled_event']
    >;
  };
}
