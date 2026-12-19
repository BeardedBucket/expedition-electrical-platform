import type { ComponentLibraryRange } from './component-library.js';

export type Millimetres3 = readonly [number, number, number];

export interface InstallationBox {
  readonly origin_mm: Millimetres3;
  readonly size_mm: Millimetres3;
}

export type ClearancePurpose =
  | 'operation'
  | 'ventilation'
  | 'cable_entry'
  | 'connection_access'
  | 'fuse_replacement'
  | 'disconnect_access'
  | 'cover_removal'
  | 'equipment_removal'
  | 'control_access'
  | 'ventilation_maintenance';

export interface InstallationClearance {
  readonly id: string;
  readonly purpose: ClearancePurpose;
  /** Distances beyond each face in the orientation's installation axes. */
  readonly before_mm: Millimetres3;
  readonly after_mm: Millimetres3;
  readonly requirement: 'mandatory' | 'advisory';
}

export interface EquipmentOrientation {
  readonly id: string;
  readonly body_axis_order: 'xyz' | 'xzy' | 'yxz' | 'yzx' | 'zxy' | 'zyx';
  readonly surface_kinds: readonly string[];
  /** An empty list is an explicit publication of no extra bounded clearances. */
  readonly clearances: readonly InstallationClearance[];
}

export type ConfigurationValue = number | string | boolean;

export interface ConfigurationValueRef {
  readonly instance_id: string;
  readonly setting_id: string;
  readonly value: ConfigurationValue;
}

/** These bindings read the existing electrical consumer's premise. Unsupported
 * dependencies remain unresolved instead of acquiring credit from the plan. */
export type ElectricalSettingBinding =
  | { readonly kind: 'switch_configuration'; readonly relationship_id: string }
  | { readonly kind: 'ac_input_current_limit' }
  | { readonly kind: 'ac_coordination_role' }
  | { readonly kind: 'dc_charger_current' }
  | { readonly kind: 'dc_charger_voltage' };

export interface InstallationSettingDependency {
  /** Source-local names bind to the same exact fitted equipment instance. */
  readonly setting_id: string;
  readonly value: ConfigurationValue;
  readonly when?: {
    readonly proposed_value?: ConfigurationValue;
    /** Static source modes in the fitted AC service contract. */
    readonly source_modes?: readonly ('shore' | 'generator' | 'inverter' | 'off')[];
  };
}

export interface InstallationSettingRequirement {
  readonly id: string;
  readonly setting:
    | { readonly kind: 'range'; readonly unit: string; readonly range: ComponentLibraryRange }
    | { readonly kind: 'choice'; readonly values: readonly ConfigurationValue[] };
  readonly factory_default?: ConfigurationValue;
  readonly dependencies?: readonly InstallationSettingDependency[];
  readonly electrical_binding?: ElectricalSettingBinding;
}

export interface InstallationPartRequirement {
  readonly id: string;
  readonly component_id?: string;
  readonly quantity: number;
  readonly kind: 'mounting_hardware' | 'accessory' | 'termination' | 'factory_lead' | 'kit_part';
}

export interface ThermalInstallationRequirements {
  readonly rating_environment_basis?: 'published-installation-environment.v1';
  readonly operating_ambient_c?: ComponentLibraryRange;
  readonly storage_ambient_c?: ComponentLibraryRange;
  readonly allowed_airflow?: readonly string[];
  readonly allowed_enclosures?: readonly string[];
  /** Per mode, independent of any project cooling-capacity observation. */
  readonly heat_rejection?: readonly { readonly mode_id: string; readonly maximum_w: number }[];
  /** Output limit over the entire declared ambient range. No interpolation. */
  readonly output_limits?: readonly {
    readonly ambient_c: ComponentLibraryRange;
    readonly maximum_w: number;
  }[];
}

export type CommissioningCheck =
  | 'orientation'
  | 'mounting_clearance'
  | 'route'
  | 'terminal'
  | 'torque'
  | 'polarity'
  | 'pe_continuity'
  | 'bonding_isolation'
  | 'protection'
  | 'configuration'
  | 'measurement';

export interface InstallationTerminationRequirements {
  readonly point_id: string;
  readonly construction: string;
  readonly connector_family?: string;
  readonly permitted_terminations: readonly string[];
  readonly required_fasteners: readonly InstallationPartRequirement[];
  readonly minimum_bend_radius_mm?: number;
  readonly strain_relief_required?: boolean;
  readonly torque_applicability?: 'required' | 'not_applicable';
  /** Exact published acceptable mating families. An unlisted mating cannot
   * borrow another family's published rating. */
  readonly mating_families?: readonly string[];
}

export interface EquipmentInstallationPublication {
  readonly version:
    'equipment-installation-requirements.v1' | 'equipment-installation-requirements.v2';
  readonly source_ref_ids: readonly string[];
  readonly mounting?: { readonly orientations: readonly EquipmentOrientation[] };
  readonly thermal?: ThermalInstallationRequirements | 'not_applicable';
  readonly terminations?: readonly InstallationTerminationRequirements[];
  readonly required_parts?: readonly InstallationPartRequirement[];
  readonly kit?: {
    readonly contents: readonly InstallationPartRequirement[];
    readonly mass_basis: 'assembly_includes_constituents' | 'assembly_excludes_constituents';
  };
  readonly settings?: readonly InstallationSettingRequirement[];
  readonly inspection?: readonly CommissioningCheck[];
  /** Independent limits for a measurement on this exact equipment. */
  readonly inspection_measurement?: {
    readonly unit: string;
    readonly accepted_range: ComponentLibraryRange;
  };
}

export interface InstallationLocation {
  readonly id: string;
  readonly surface_kind: string;
  readonly volume: InstallationBox;
  readonly obstructions: readonly { readonly id: string; readonly volume: InstallationBox }[];
  readonly thermal?: {
    readonly ambient_c: ComponentLibraryRange;
    readonly storage_ambient_c?: ComponentLibraryRange;
    readonly airflow: string;
    readonly enclosure: string;
    readonly cooling_capacity?: readonly {
      readonly mode_id: string;
      readonly maximum_w: number;
      readonly assumption_id: string;
    }[];
  };
}

export interface ProposedEquipmentPlacement {
  readonly instance_id: string;
  readonly component_id: string;
  readonly location_id: string;
  readonly orientation_id: string;
  readonly origin_mm: Millimetres3;
}

export interface ProposedConductorRoute {
  /** Existing fitted conductor identity, including separate return and PE. */
  readonly conductor_id: string;
  readonly assumption_id: string;
  readonly length:
    | {
        readonly kind: 'proposed' | 'measured';
        readonly one_way_m: number;
      }
    | { readonly kind: 'unestablished' };
  readonly location_ids: readonly string[];
  readonly routing?: string;
  readonly bundle_id?: string;
  readonly bundle_size?: number;
  readonly current_carrying_count?: number;
  readonly environment?: string;
  readonly ambient_c?: number;
  readonly conductor_temperature_c?: number;
  readonly bend_radius_mm?: number;
  readonly strain_relief?: boolean;
  readonly entry?: string;
}

export interface ProposedInstallationTermination {
  readonly conductor_id: string;
  readonly endpoint_id: string;
  readonly point_id: string;
  readonly construction: string;
  readonly mating_family?: string;
}

export interface ProposedInstallationSetting {
  readonly instance_id: string;
  readonly component_id: string;
  readonly setting_id: string;
  readonly proposed?: ConfigurationValue;
  readonly required?: ConfigurationValue;
  readonly requires?: readonly ConfigurationValueRef[];
}

export interface ProposedInstallationPartFit {
  readonly owner_instance_id: string;
  readonly requirement_id: string;
  readonly component_id: string;
  readonly quantity: number;
  readonly fitted_instance_id?: string;
  readonly included_from?: { readonly owner_instance_id: string; readonly constituent_id: string };
}

export interface InstallationPurchaseBasis {
  readonly item_id: string;
  readonly source: {
    readonly reference: string;
    readonly observed_at?: string;
  };
  readonly availability?: 'available' | 'unavailable';
  /** Pack size is in the specified installed base unit. */
  readonly package?: { readonly unit: 'each' | 'm'; readonly quantity: number };
  readonly cut_allowance_m?: number;
  readonly price?: { readonly currency: string; readonly per_package: number };
  readonly installed_mass_per_unit_kg?: number;
  readonly package_mass_kg?: number;
}

export interface CommissioningEvidence {
  readonly subject_id: string;
  readonly check: CommissioningCheck;
  readonly state: 'reported' | 'independently_verified' | 'adverse';
  readonly assumption_id: string;
  readonly reference: string;
  readonly proposed_installation_digest: string;
  readonly actual_setting?: ConfigurationValue;
  readonly measurement?: { readonly value: number; readonly unit: string };
}

export interface CommissioningCriterion {
  readonly subject_id: string;
  readonly check: CommissioningCheck;
  readonly requirement: 'mandatory' | 'advisory';
  readonly assumption_id: string;
  readonly reference: string;
  readonly measurement?: {
    readonly unit: string;
    readonly accepted_range: ComponentLibraryRange;
  };
}

export interface ProposedInstallation {
  readonly version: 'proposed-installation.v1' | 'proposed-installation.v2';
  readonly id: string;
  readonly assumption_id: string;
  readonly locations: readonly InstallationLocation[];
  readonly placements: readonly ProposedEquipmentPlacement[];
  readonly fixed_placements: readonly ProposedEquipmentPlacement[];
  /** The project permits only these locations for automatic rectangular placement. */
  readonly placement_search?: readonly {
    readonly instance_id: string;
    readonly allowed_location_ids: readonly string[];
  }[];
  readonly retained_instance_ids?: readonly string[];
  readonly routes: readonly ProposedConductorRoute[];
  readonly terminations: readonly ProposedInstallationTermination[];
  readonly settings: readonly ProposedInstallationSetting[];
  readonly fitted_parts: readonly ProposedInstallationPartFit[];
  readonly purchasing: readonly InstallationPurchaseBasis[];
  /** Project-supplied quote terms, per currency and independent of equipment data. */
  readonly commercial_terms?: readonly {
    readonly currency: string;
    readonly source_reference: string;
    readonly shipping?: number;
    readonly tax?: number;
  }[];
  readonly commissioning: readonly CommissioningEvidence[];
  readonly commissioning_criteria?: readonly CommissioningCriterion[];
}
