import type { ComponentLibraryRange as Range } from './component-library.js';

export type DcFaultSourceResponse =
  | { readonly kind: 'resistive_voltage_source'; readonly internal_resistance_ohm: Range }
  | {
      readonly kind: 'current_limited_output';
      readonly prospective_a: Range;
      readonly compliance_voltage_v: Range;
    };

export interface DcFaultSourcePremise {
  /** Exact product and supplying interface. An endpoint restriction may
   * narrow this evidence to one installation instance of the same product. */
  readonly component_id: string;
  readonly port_id: string;
  readonly endpoint_id?: string;
  readonly assumption_id: string;
  readonly voltage_v: Range;
  readonly available_s: number;
  readonly battery_state?: { readonly soc: Range; readonly cell_temperature_c: Range };
  readonly response: DcFaultSourceResponse;
}

export interface AutomaticDcFaultBasis {
  readonly version:
    | 'automatic-dc-fault-basis.v1'
    | 'automatic-dc-fault-basis.v2'
    | 'automatic-dc-fault-basis.v3'
    | 'automatic-dc-fault-basis.v4';
  /** The design premise locates both single-pole breaker terminals beside the
   * named branch return connection. Fitting binds the actual rail terminal. */
  readonly branch_return_taps?: readonly {
    readonly load_id: string;
    readonly assumption_id: string;
  }[];
  readonly assumption_id: string;
  readonly selectivity?: {
    readonly version: 'dc-protection-selectivity.v1';
    readonly assumption_id: string;
    readonly kind: 'required' | 'advisory';
    /** States after opening remain within the qualified radial fault model.
     * This does not grant restart, backfeed redistribution or waveform credit. */
    readonly interruption: 'radial_open_only';
  };
  /** Complete bounded design cases apply across the declared source state
   * and all temperatures covered by the installed conductor premise. */
  readonly conductor_temperature_c: Range;
  readonly ambient_temperature_c: Range;
  readonly battery_state?: { readonly soc: Range; readonly cell_temperature_c: Range };
  readonly fault:
    | { readonly kind: 'bolted_positive_to_negative' }
    | { readonly kind: 'resistive_positive_to_negative'; readonly resistance_ohm: Range }
    | { readonly kind: 'unestablished_return' };
  /** Applicable loop dynamic, independently established for the declared
   * installation and fault mode. Source continuous ratings cannot supply it. */
  readonly dc_time_constant_ms?: number;
  readonly required_maximum_clearing_s: number;
  readonly sources: readonly DcFaultSourcePremise[];
  readonly contacts: readonly {
    readonly mating_family: string;
    readonly material: string;
    readonly resistance_ohm: Range;
  }[];
  readonly passive_paths?: readonly {
    readonly component_id: string;
    readonly relationship_id: string;
    readonly resistance_ohm: Range;
    /** Scope the same explicit resistance interval to each fitted spoke of
     * an established star rail. A conductive group alone only proves connectivity. */
    readonly rail_layout?: 'terminal_spokes_to_common_node';
    readonly working_voltage_v?: number;
    readonly withstand_a2s?: number;
    readonly maximum_clearing_s?: number;
  }[];
  readonly coincident?: readonly {
    readonly source_endpoint_ids: readonly string[];
    readonly assumption_id: string;
    /** Interruption only removes the applicable source. No restart or
     * mode change is credited in any surviving source. */
    readonly interruption: 'open_only';
  }[];
  readonly parallel_fault?: {
    readonly assumption_id: string;
    readonly basis: 'full_current_on_any_surviving_leg';
  };
}

export const usesPhysicalDcFaultGeometry = (basis: AutomaticDcFaultBasis | undefined) =>
  basis?.version === 'automatic-dc-fault-basis.v2' ||
  basis?.version === 'automatic-dc-fault-basis.v3' ||
  basis?.version === 'automatic-dc-fault-basis.v4';

export interface InstalledBranchFaultTap {
  readonly protective_edge_id: string;
  readonly negative_wire_edge_id: string;
  readonly negative_binding_id: string;
  readonly negative_point_id: string;
  readonly assumption_id: string;
}

export interface InstalledAutomaticDcFaults {
  readonly basis: AutomaticDcFaultBasis;
  readonly branch_return_taps?: readonly InstalledBranchFaultTap[];
  /** Scope of the independently supplied circuit.fault, reproduced from the
   * applicable physical sites, source states, and protective position. */
  readonly explicit_circuit_scopes?: readonly {
    readonly protective_edge_id: string;
    readonly coverage_digest: string;
  }[];
  /** An optional exact receipt commitment has no engineering authority.
   * The installed evaluator reconstructs the complete trace in every case. */
  readonly expected_receipt_digest?: string;
}
