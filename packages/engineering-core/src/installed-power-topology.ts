import type { InstalledAcSystem } from './ac-design-contracts.js';
import type { InstalledContactBasis, InstalledPvVoltage } from './conditional-engineering.js';
import type { ReferenceSystem } from './reference-system.js';
import type { InstalledConnectionVerification } from './physical-connections.js';
import type { SourceProtectionIntent } from './source-protection-coverage.js';
import type { FittedConductorRun, InstalledCircuitWitness } from './installed-circuit.js';
import type { InstalledReturnLink } from './installed-return-path.js';
import type { InstalledDcConversionPoint } from './directional-dc-conversion.js';
import type { InstalledPvArray } from './installed-pv-array.js';
import type { InstalledStorageAssembly } from './installed-storage-assembly.js';
import type { FittedRouteRealization } from './fitted-route-refinement.js';
import type { InstalledSystemContext } from './installed-system-context.js';

/** Installation owns domain assignments, wiring and enabled paths, never product capabilities. */
export interface InstalledElectricalDomain {
  readonly id: string;
  readonly kind: 'dc' | 'pv_dc' | 'ac';
  readonly nominal_voltage_v?: number;
  readonly frequency_hz?: number;
}

export interface InstalledPowerBinding {
  readonly connection_verification?: InstalledConnectionVerification;
  /** A project obligation can persist when the fitted witness is unavailable. */
  readonly connection_verification_required?: true;
  /** A PV series member is associated with its aggregate source domain; its
   * individual output is not electrically parallel to that whole string. */
  readonly binding_scope?: 'pv_series_member';
  readonly id: string;
  readonly instance_id: string;
  readonly port_id: string;
  readonly domain_id: string;
}

export type InstalledPowerEdge =
  | { readonly id: string; readonly kind: 'wire'; readonly from: string; readonly to: string }
  | {
      readonly id: string;
      readonly kind: 'power_path';
      readonly from: string;
      readonly to: string;
      readonly instance_id: string;
      readonly power_path_id: string;
      readonly pv_voltage_basis?: InstalledPvVoltage;
    }
  | {
      readonly id: string;
      readonly kind: 'conductive';
      readonly from: string;
      readonly to: string;
      readonly instance_id: string;
      readonly relationship_id: string;
      readonly switching_configuration_id?: string;
      /** Bounded carry point for a selected passive DC contact. Project inputs
       * describe the closed circuit, with no switching or interruption claim. */
      readonly contact_operating_point?: {
        readonly maximum_voltage_v: number;
        readonly maximum_continuous_current_a: number;
        readonly assumption_id: string;
        readonly fitted_basis?: InstalledContactBasis;
        readonly continuous_rating_applicability: 'confirmed' | 'unresolved';
      };
    };

export interface InstalledPowerTopology {
  readonly port_constraint_interpretation?: 'logical-port-recommendations.v1';
  readonly upstream_protection_basis?: 'distribution-upstream-protection.v1';
  readonly directional_rating_basis?: 'directional-rating-applicability.v1';
  readonly consumption_rating_basis?: 'published-consumption-applicability.v1';
  readonly published_domain_basis?: 'logical-domain-evidence.v1';
  readonly terminal_rating_basis?: 'terminal-rating-applicability.v1';
  readonly proposed_installation?: import('./practical-installation-contracts.js').ProposedInstallation;
  readonly automatic_dc_faults?: import('./dc-fault-contracts.js').InstalledAutomaticDcFaults;
  readonly fitted_route_realization?: FittedRouteRealization;
  readonly storage_assembly?: InstalledStorageAssembly;
  readonly pv_array?: InstalledPvArray;
  readonly pv_arrays?: readonly InstalledPvArray[];
  readonly directional_dc_conversion?: readonly InstalledDcConversionPoint[];
  readonly shared_dc_cables?: readonly {
    readonly id: string;
    readonly wire_edge_ids: readonly string[];
  }[];
  readonly ac_system?: InstalledAcSystem;
  readonly dc_dispatch?: {
    readonly version:
      | 'installed-dc-dispatch.v1'
      | 'installed-dc-dispatch.v2'
      | 'installed-dc-dispatch.v3'
      | 'installed-dc-dispatch.v4'
      | 'installed-dc-dispatch.v5';
    readonly fitted_operating?: {
      readonly version: 'fitted-dc-operating.v1' | 'fitted-dc-operating.v2';
      readonly assumption_id: string;
      readonly status: import('./engineering-passport-contracts.js').PassportStatus;
      readonly house_adjustment_w: number;
      /** Actual source resource and input terminals. Installed v5 rederives both from its exact source routes. */
      readonly sources?: readonly {
        readonly domain_id: string;
        readonly terminal_w: number;
        readonly resource_w: number;
      }[];
      readonly basis?: import('./dc-system-design-contracts.js').DcFittedOperationBasis;
      readonly domains?: readonly import('./fitted-operating-losses.js').FittedDcRadialInput[];
    };
    /** Normal AC dispatch changes only. Physical switching and fault exposure stay as declared. */
    readonly normal_ac_dispatch?: 'charging_disabled' | 'selected_supply_disabled';
    readonly mission_basis?: {
      readonly minimum_soc: number;
      readonly maximum_soc: number;
      readonly cell_temperature_c?: number;
      readonly bms_discharge_permission?: 'confirmed' | 'inhibited';
      readonly maximum_feeder_drop_v: number;
      readonly unestablished_source_ids: readonly string[];
    };
    readonly assumption_id: string;
    readonly requested_load_w: number;
    readonly delivered_load_w: number;
    readonly storage_current_a: number;
    readonly discharge_enabled?: boolean;
  };
  readonly source_protection?: SourceProtectionIntent;
  readonly fitted_conductors?: readonly FittedConductorRun[];
  readonly return_links?: readonly InstalledReturnLink[];
  readonly installed_circuits?: readonly InstalledCircuitWitness[];
  readonly domains: readonly InstalledElectricalDomain[];
  readonly bindings: readonly InstalledPowerBinding[];
  /** Directed edges are explicit; bidirectional operation needs two edges. Domain IDs are bus endpoints. */
  readonly edges: readonly InstalledPowerEdge[];
  readonly bonding_contexts?: readonly {
    readonly id: string;
    readonly instance_id: string;
    readonly terminal_id: string;
    readonly domain_id: string;
    readonly intended_role: 'dc_return' | 'ac_protective_earth' | 'chassis_bond' | 'unresolved';
    readonly source_ref_ids: readonly string[];
  }[];
}

/** Additive logical-power view of the existing installation, not a second component-instance model. */
export interface InstalledSystemArchitecture {
  readonly installation: ReferenceSystem;
  readonly power_topology: InstalledPowerTopology;
}

/** Resolve physical fittings on the bank rail while retaining the logical
 * domain role. Keep this topology lookup independent of the Node-only storage
 * evaluator so shared circuit code can also use it in the configurator. */
export function storagePhysicalBinding(
  context: Pick<InstalledSystemContext, 'topology' | 'bindings'>,
  endpoint: string,
) {
  const assembly = context.topology.storage_assembly;
  return context.bindings.get(
    assembly?.bank_binding_id === endpoint ? assembly.rail_binding_id : endpoint,
  );
}
