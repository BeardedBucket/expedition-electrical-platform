import type { ComponentLibraryRecord } from './component-library.js';
import type { PassportAssumption } from './engineering-passport-contracts.js';
import type { ConductorLeg } from './installed-circuit.js';
import type { ChargingControlPlan } from './charging-control.js';
import type { PreferenceProfile, RecommendationContext } from './recommendation-contracts.js';

export interface DcDesignLoad {
  readonly id: string;
  readonly voltage_v: number;
  readonly running_power_w: number;
  readonly branch_length_m: number;
  readonly requires_isolation?: boolean;
}

export interface DcDesignOperatingCase {
  readonly id: string;
  readonly hours: number;
  /** Every named load operates concurrently for this interval. */
  readonly active_load_ids: readonly string[];
  /** External source availability for this case, in input watts. */
  readonly source_available_w: number;
  /** Desired battery branch current when charging is available. */
  readonly requested_charge_a: number;
}

export interface DcDesignCable {
  readonly id: string;
  readonly cable: Omit<ConductorLeg, 'length_m'>;
}

export interface DcDesignFixedEquipment {
  readonly component_id: string;
  readonly role: 'storage' | 'charging' | 'conversion';
  /** For conversion, fixes the converter for the group owning this load. */
  readonly load_id?: string;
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
  readonly startup:
    | { readonly kind: 'no_additional_duty' }
    | { readonly kind: 'single_event'; readonly peak_a: number; readonly duration_s: number };
}

/** Input owns needs and project premises. There are no selected terminals,
 * conductor sizes, protective devices, internal IDs or completed routes. */
export interface DcDesignInput {
  readonly schema_version: 'dc-system-design.v1';
  readonly id: string;
  readonly loads: readonly DcDesignLoad[];
  readonly house_voltages_v: readonly number[];
  readonly operating_cases: readonly DcDesignOperatingCase[];
  readonly storage: {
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
    /** Project operating envelope for the modeled battery, with independent
     * source publication required for applicable temperature/current. */
    readonly operation?: {
      readonly cell_temperature_c: number;
      readonly charge_enabled: boolean;
      readonly discharge_enabled: boolean;
    };
  };
  readonly source: {
    readonly id: string;
    readonly voltage_v: number;
    readonly maximum_current_a: number;
    /** A fixed, independent source's actual product can be used where available. */
    readonly component_id?: string;
  };
  readonly charging_control?: Omit<ChargingControlPlan, 'bank_id' | 'intervals' | 'sources'> & {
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

export interface DcDemandCase {
  readonly id: string;
  readonly hours: number;
  readonly active_load_ids: readonly string[];
  readonly load_bus_w: number;
  readonly source_available_w: number;
  readonly requested_charge_a: number;
  readonly charge_output_w: number;
  readonly charger_input_w: number;
  readonly battery_current_a: number;
}
