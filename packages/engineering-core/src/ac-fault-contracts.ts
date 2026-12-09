import type { AcSourceMode, FittedAcConductor } from './ac-design-contracts.js';
import type { ComponentLibraryRange as Range } from './component-library.js';

export type AcFaultClass = 'l1_neutral' | 'l2_neutral' | 'l1_l2' | 'l1_pe' | 'l2_pe';

export interface AcFaultImpedance {
  readonly resistance_ohm: Range;
  readonly reactance_ohm?: Range;
}

export interface AcProspectiveFault {
  readonly prospective_a: Range;
  readonly working_voltage_v: Range;
  readonly power_factor?: Range;
  readonly dynamics?: 'published_rms_pf_test_conditions';
  readonly maximum_clearing_s: number;
}

export interface AcFaultExposureLimit {
  readonly maximum_clearing_s: number;
  readonly maximum_a2s: number;
}

export interface AcFaultStudy extends AcProspectiveFault {
  readonly assumption_id: string;
  readonly frequency_hz: Range;
  readonly let_through?: AcFaultExposureLimit;
}

export interface AcFaultResponse {
  readonly assumption_id: string;
  readonly source_instance_id: string;
  readonly component_id: string;
  readonly port_id: string;
  readonly mode: Exclude<AcSourceMode, 'off'>;
  readonly fault_class: AcFaultClass;
  /** A joint series-winding response is a separate project premise for the
   * exact model pair. It supplies no coordinated normal-operation authority. */
  readonly coordinated_peer?: {
    readonly instance_id: string;
    readonly component_id: string;
    readonly configuration_id: string;
    readonly primary_firmware_id: string;
    readonly secondary_firmware_id: string;
    readonly communication_component_id: string;
  };
  readonly voltage_v: Range;
  readonly frequency_hz: Range;
  readonly available_s: number;
  readonly dynamics?: AcProspectiveFault['dynamics'];
  /** Source-end coverage is independent of the winding or limiter. */
  readonly upstream_protection?: AcFaultStudy;
  readonly response:
    | { readonly kind: 'series_voltage_source'; readonly internal: AcFaultImpedance }
    | {
        readonly kind: 'current_limited_output';
        readonly prospective_a: Range;
        readonly compliance_voltage_v: Range;
        readonly power_factor?: Range;
        readonly recovery: 'latched' | 'unestablished';
        /** Published fault exposure bounded without crediting electronic interruption. */
        readonly upper_exposure?: AcFaultExposureLimit;
      };
}

/** Numeric bounds are authority supplied by the independent study. The three
 * commitments identify the particular modeled premises it was studied against.
 * Unknown solver inputs are explicit in those premises, so an independent
 * study can apply even when the automatic model is incomplete. */
export interface AcFaultStudyConditions {
  readonly frequency_hz: Range;
  readonly ambient_c: Range;
  readonly conductor_temperature_c: Range;
  readonly maximum_clearing_s: number;
  readonly source_response_digest: string;
  readonly path_impedance_digest: string;
  readonly interruption_assumptions_digest: string;
}

export interface AcAutomaticFaultBasis {
  readonly version: 'automatic-ac-fault-basis.v1' | 'automatic-ac-fault-basis.v2';
  readonly assumption_id: string;
  readonly frequency_hz: Range;
  readonly conductor_temperature_c: Range;
  readonly ambient_c: Range;
  readonly maximum_clearing_s: number;
  readonly cases: readonly {
    readonly id: string;
    readonly fault_class: AcFaultClass;
    readonly fault:
      { readonly kind: 'bolted' } | { readonly kind: 'resistive'; readonly resistance_ohm: Range };
    readonly qualification: 'automatic_required' | 'automatic_or_scoped_study';
  }[];
  readonly sources: readonly AcFaultResponse[];
  readonly cables: readonly {
    readonly cable_id: string;
    readonly area_mm2: number;
    readonly material: string;
    readonly resistance_ohm_per_m: Range;
    readonly reactance_ohm_per_m?: Range;
  }[];
  readonly field_contacts: readonly {
    readonly mating_family: string;
    readonly material: string;
    readonly impedance: AcFaultImpedance;
    readonly withstand_a2s?: number;
    readonly working_voltage_v?: number;
    readonly maximum_clearing_s?: number;
  }[];
  readonly passive_paths: readonly {
    readonly component_id: string;
    readonly relationship_id: string;
    readonly impedance: AcFaultImpedance;
    readonly withstand_a2s?: number;
    readonly working_voltage_v?: number;
    readonly maximum_clearing_s?: number;
  }[];
  readonly explicit_studies?: readonly {
    readonly site_id: string;
    readonly scope_digest: string;
    readonly electrical_conditions?: AcFaultStudyConditions;
    readonly study: AcFaultStudy;
  }[];
  /** The separately scoped return runs only to the declared physical tap. */
  readonly return_taps?: readonly {
    readonly id: string;
    readonly assumption_id: string;
    readonly mode: Exclude<AcSourceMode, 'off'>;
    readonly case_id: string;
    readonly instance_id: string;
    readonly port_role: string;
    readonly return_lead_id: string;
    readonly lead_end: 'from' | 'to';
    readonly length_m: number;
    readonly tap_impedance: AcFaultImpedance;
    readonly tap_withstand_a2s: number;
    readonly maximum_clearing_s: number;
    readonly working_voltage_v: number;
  }[];
  /** Simultaneous exact-unit studies include contributor bounds through total
   * clearing, including redistribution after one output interrupts. */
  readonly parallel_output_studies?: readonly {
    readonly site_id: string;
    readonly scope_digest: string;
    readonly electrical_conditions: AcFaultStudyConditions;
    readonly interruption: 'joint_envelope_through_total_clearing';
    readonly study: AcFaultStudy;
    readonly contributors: readonly {
      readonly instance_id: string;
      readonly study: AcFaultStudy;
    }[];
  }[];
  /** Joint downstream assist evidence owns the specified fitted path scope. */
  readonly assist_output_study?: {
    readonly scope_digest: string;
    readonly electrical_conditions?: AcFaultStudyConditions;
    readonly study: AcFaultStudy;
    readonly interruption: 'joint_envelope_through_total_clearing';
    /** Independent bound on each nonshared contributor path during the joint event,
     * including after one source interrupts and through total clearing. */
    readonly nonshared_let_through: AcFaultExposureLimit;
  };
}

export interface InstalledAutomaticAcFaults {
  readonly basis: AcAutomaticFaultBasis;
  readonly expected_receipt_digest?: string;
}

export const acFaultConductors: Readonly<
  Record<AcFaultClass, readonly [FittedAcConductor, FittedAcConductor]>
> = {
  l1_neutral: ['ac_line', 'ac_neutral'],
  l2_neutral: ['ac_line_2', 'ac_neutral'],
  l1_l2: ['ac_line', 'ac_line_2'],
  l1_pe: ['ac_line', 'protective_earth'],
  l2_pe: ['ac_line_2', 'protective_earth'],
};
