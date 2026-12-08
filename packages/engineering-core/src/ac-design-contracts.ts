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

export interface AcSupplyPremise extends AcContinuousRating {
  readonly assumption_id: string;
  readonly voltage_v: ComponentLibraryRange;
  readonly frequency_hz: ComponentLibraryRange;
  readonly waveform: 'sinusoidal';
  readonly fault?: AcFaultBasis;
  readonly timed?: AcServiceRating;
  readonly bonding?: 'bonded' | 'floating';
}

export type AcSourceMode = 'shore' | 'generator' | 'inverter' | 'off';
export type AcArrangement = 'combined' | 'separate';
export interface AcOperatingState {
  readonly source: AcSourceMode;
  /** When supplied, independently declares which external sources remain
   * available. Selection alone cannot override an explicit loss. */
  readonly available_sources?: readonly ('shore' | 'generator')[];
  readonly active_load_ids: readonly string[];
  readonly charge_enabled: boolean;
  readonly startup_load_id?: string;
}
export interface AcLoadRequirement {
  readonly id: string;
  readonly running_w: number;
  readonly power_factor?: number;
  readonly lead_length_m: number;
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
  readonly loads: readonly AcLoadRequirement[];
  /** A missing source premise is an open engineering input for that mode. */
  readonly sources: Readonly<Partial<Record<'shore' | 'generator', AcSupplyPremise>>>;
  readonly arrangements?: readonly AcArrangement[];
  /** Explicit physical conversion inventory on mission designs. Omitted by E5 artifacts. */
  readonly conversion?: { readonly inverter: boolean; readonly charger: boolean };
  readonly fixed_equipment?: Partial<Readonly<Record<AcEquipmentRole, string>>>;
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
  readonly ambient_c: ComponentLibraryRange;
  readonly ports: Readonly<Record<string, string>>;
  readonly continuous: AcContinuousRating;
  readonly inversion?: AcInversionRating;
  readonly charging?: AcChargingRating;
  readonly passthrough?: AcTransferRating & { readonly path_id: string };
  readonly shared_input?: AcContinuousRating;
  /** Keys name static project modes. Existing switch configurations own the
   * conductive relationships, including neutral and bond relay contacts. */
  readonly mode_configurations?: Readonly<Record<string, string>>;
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
      readonly test_waveform: 'sinusoidal_ac';
      readonly test_current_ma: ComponentLibraryRange;
      readonly maximum_trip_s: number;
      readonly additional_conditions?: readonly string[];
    };
  };
}

/** Publication for the exact physical battery member and its BMS under load. */
export interface BatteryDischargeService {
  readonly port_id: string;
  readonly source_ref_ids: readonly string[];
  readonly terminal_voltage_v: ComponentLibraryRange;
  readonly cell_temperature_c: ComponentLibraryRange;
  readonly soc: ComponentLibraryRange;
  readonly bms: 'permits_discharge' | 'interrupts';
  readonly continuous_a: number;
  readonly timed?: ServiceTransientLimit;
  readonly additional_conditions?: readonly string[];
}

export interface AcStartupStoragePoint {
  readonly starting_wh: number;
  readonly ending_wh: number;
  readonly accessible_capacity_wh: number;
  readonly reserve_wh: number;
  readonly discharge_efficiency: number;
  readonly cell_temperature_c: number;
}

export interface AcOperatingFlow {
  readonly requested_w: number;
  readonly requested_va: number;
  readonly rms_voltage_v: number;
  readonly load_a: number;
  readonly delivered_w: number;
  readonly unserved_wh: number;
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

export interface FittedAcEquipment {
  readonly instance_id: string;
  readonly component_id: string;
}
export interface FittedAcLead {
  readonly id: string;
  readonly cable_id: string;
  readonly conductor: 'ac_line' | 'ac_neutral' | 'protective_earth';
  readonly from: Termination;
  readonly to: Termination;
  readonly leg: ConductorLeg;
}
export interface InstalledAcSystem {
  readonly version: 'installed-ac-system.v1' | 'installed-ac-system.v2' | 'installed-ac-system.v3';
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
    readonly version: 'fitted-ac-operating.v1' | 'fitted-ac-operating.v2';
    readonly basis: import('./dc-system-design-contracts.js').DcFittedOperationBasis;
    readonly scheduled_event?: NonNullable<
      import('./dc-system-design-contracts.js').DcDesignOperatingCase['scheduled_event']
    >;
  };
}
