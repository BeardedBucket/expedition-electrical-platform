export const CIRCUIT_SCOPES = [
  'branch',
  'feeder',
  'service',
  'battery',
  'charging',
  'pv',
  'shore',
  'generator_output',
] as const;
export type CircuitScope = (typeof CIRCUIT_SCOPES)[number];
export type InstallationClass =
  | 'rv'
  | 'van'
  | 'trailer'
  | 'park_model'
  | 'boat'
  | 'building'
  | 'workshop'
  | 'off_grid'
  | 'mobile_transportable_unit';
export type Assessment = 'new' | 'modification' | 'existing';
export type Duty = 'continuous' | 'noncontinuous' | 'unknown';
export type SizingTarget = 'conductor' | 'ocpd';
export type ProtectionReference = 'published_base_conductor_ampacity';

export interface StandardSource {
  readonly url: string;
  readonly locator: string;
}

export interface InstallationContext {
  readonly class: InstallationClass;
  readonly assessment: Assessment;
  /** The governing installation/assessment date is explicit for repeatable replay. */
  readonly date: string;
  readonly country?: string;
  readonly region?: string;
  readonly authority?: string;
  readonly construction_date?: string;
  readonly model_year?: number;
}

export interface StandardsCircuitScope {
  readonly id: string;
  readonly scope: CircuitScope;
  readonly domain: 'ac' | 'dc';
  readonly nominal_voltage_v?: number;
  readonly phases?: number;
  readonly frequency_hz?: number;
  readonly ambient_c?: number;
  /** An affirmative or negative installed premise needs a project witness.
   * A missing entry does not establish an exclusion or an exception. */
  readonly premises?: readonly {
    readonly id: string;
    readonly value: boolean;
    readonly assumption_id: string;
  }[];
}

export interface SizingFactors {
  readonly continuous: number;
  readonly noncontinuous: number;
}

/** Portable declaration. Only separately injected deployment authority can
 * make the requested activation effective. */
export interface ProjectDefaultPolicy {
  readonly id: string;
  readonly version: string;
  readonly installation: InstallationContext;
  /** A policy without a validity interval covers only its declared date. */
  readonly effective?: { readonly from: string; readonly until?: string };
  readonly portability?: 'jurisdiction_independent';
  readonly activation:
    | { readonly state: 'draft' }
    | {
        readonly state: 'owner_authorized';
        readonly owner: string;
        readonly decision_id: string;
      };
  readonly scopes: readonly {
    readonly id: string;
    readonly scope?: CircuitScope;
    readonly domain?: 'ac' | 'dc';
    readonly context?: {
      readonly nominal_voltage_v?: SizingRange;
      readonly ambient_c?: SizingRange;
      readonly frequency_hz?: SizingRange;
      readonly phases?: number;
      readonly premises?: Readonly<Record<string, boolean>>;
    };
    readonly rationale: string;
    readonly conductor?: {
      readonly basis: 'fallback' | 'project_requirement';
      readonly factors: SizingFactors;
    };
    readonly ocpd?: {
      readonly basis: 'fallback' | 'project_requirement';
      readonly factors: SizingFactors;
    };
    /** Independent design floor on corrected conductor ampacity. */
    readonly conductor_to_protector_factor?: number;
    readonly protection_first?: {
      readonly additional_margin?: {
        readonly fraction: number;
        readonly kind: 'minimum' | 'preference';
      };
    };
    readonly terminal_floor_a?: number;
    readonly passive_floor_a?: number;
    readonly preferred_headroom?: {
      readonly fraction: number;
      readonly basis: 'selected_ocpd' | 'required_corrected_ampacity';
    };
    readonly provisional_drop?: {
      readonly kind: 'volts' | 'percent';
      readonly value: number;
      readonly basis_voltage_v: number;
    };
  }[];
}

export interface SizingRange {
  readonly min: number;
  readonly max: number;
}

export interface StandardsPlan {
  readonly version: 'electrical-standards-plan.v1' | 'electrical-standards-plan.v2';
  readonly registry_version: string;
  readonly installation: InstallationContext;
  readonly circuits: readonly StandardsCircuitScope[];
  readonly selections: readonly {
    readonly profile_id: string;
    readonly use: 'binding' | 'incorporated' | 'voluntary' | 'advisory' | 'unknown';
  }[];
  readonly project_minimums?: readonly {
    readonly id: string;
    readonly circuit_id: string;
    readonly target: SizingTarget;
    readonly basis: 'fallback' | 'project_requirement';
    readonly assumption_id: string;
    readonly factors: SizingFactors;
  }[];
  readonly preferences?: readonly {
    readonly circuit_id: string;
    readonly fraction: number;
    readonly basis: 'selected_ocpd' | 'required_corrected_ampacity';
  }[];
}

export interface StandardApplicability {
  readonly classes?: readonly InstallationClass[];
  readonly countries?: readonly string[];
  readonly scopes?: readonly CircuitScope[];
  readonly domains?: readonly ('ac' | 'dc')[];
  readonly assessments?: readonly Assessment[];
  readonly max_nominal_v?: number;
  readonly nominal_below_v?: number;
  readonly phases?: number;
  readonly required_premises?: readonly string[];
  readonly excluded_premises?: readonly string[];
}

export type StandardRuleEffect =
  | {
      readonly kind: 'load_multiplier';
      readonly target: SizingTarget;
      readonly factors: SizingFactors;
    }
  | { readonly kind: 'demand_multiplier'; readonly fraction: number }
  | {
      readonly kind: 'ocpd_max_reference';
      readonly reference: ProtectionReference;
      readonly basis_id: string;
      readonly factor: number;
    }
  | { readonly kind: 'ocpd_min_nominal_voltage' }
  | { readonly kind: 'ocpd_max_takeoff_length'; readonly maximum_m: number };

export interface StandardRule {
  readonly id: string;
  readonly applicability: StandardApplicability;
  readonly source: StandardSource;
  readonly effect: StandardRuleEffect;
  /** A reviewed amendment replaces these exact same-calculation rule identities.
   * Overlapping rules without this relationship remain a conflict. */
  readonly replaces?: readonly string[];
}

export interface StandardsProfile {
  readonly id: string;
  readonly publisher: string;
  readonly document: string;
  readonly edition: string;
  readonly lifecycle: 'published' | 'historical' | 'withdrawn' | 'draft' | 'synthetic';
  readonly source: StandardSource;
  readonly related?: readonly string[];
  readonly history?: readonly string[];
  readonly applicability: StandardApplicability;
  readonly adoptions?: readonly {
    readonly country: string;
    readonly region?: string;
    readonly authority?: string;
    readonly from: string;
    readonly until?: string;
    readonly use: 'binding' | 'incorporated';
    readonly source: StandardSource;
  }[];
  /** A bounded rule set can still leave other requirements unmodeled. */
  readonly open_obligations: readonly string[];
  readonly rules: readonly StandardRule[];
}

export interface StandardsRegistry {
  readonly version: string;
  readonly profiles: readonly StandardsProfile[];
}
