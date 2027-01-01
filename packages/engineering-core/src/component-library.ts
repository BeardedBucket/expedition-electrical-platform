import { validConstraint, type Applicability } from './applicability.js';
import {
  integralSourceProtectionErrors,
  type IntegralSourceProtection,
} from './source-protection-coverage.js';
import {
  conditionalEngineeringErrors,
  type ConditionalEngineering,
} from './conditional-engineering.js';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse as parseYaml } from 'yaml';
import componentSchema from '../../../data/schemas/component.schema.json' with { type: 'json' };
import { authoredProtectionTopologyErrors } from './authored-protection.js';
import {
  circuitProtectionErrors,
  type CircuitProtectionSpecification,
  type TerminalRating,
} from './installed-circuit.js';
import { engineeringProfileErrors, type EngineeringProfile } from './engineering-profile.js';
import { physicalConnectionErrors, type PhysicalConnectionModel } from './physical-connections.js';
import { installationPublicationErrors } from './component-installation-validation.js';
import {
  isPowerTerminal,
  publishedTerminalAssignments,
  type PublishedTerminalAssignment,
} from './terminal-assignments.js';
export { isPowerTerminal, publishedTerminalAssignments } from './terminal-assignments.js';
import {
  validateOrientationConstraint,
  type BodyEnvelopeMm,
  type OrientationConstraintSpec,
  type RequiredEnvelopeMm,
} from './geometry.js';

export type ComponentVerificationStatus = 'unverified' | 'partially_verified' | 'verified';
export type CompatibilityStatus = 'compatible' | 'incompatible' | 'unknown';
export type AdvisoryStatus = 'info' | 'watch' | 'advisory' | 'critical';
export type RecommendationEffect = 'none' | 'warn' | 'suppress_default' | 'exclude';
export type CompatibilityCheckName =
  | 'voltage'
  | 'current'
  | 'power'
  | 'interface'
  | 'accessory'
  | 'converter'
  | 'fit'
  | 'weight'
  | 'advisory';

export interface ComponentLibrarySourceRef extends Record<string, unknown> {
  id?: string;
  title?: string;
  type?: string;
  source_type?: string;
  uri?: string;
  url?: string;
  manufacturer_document_id?: string;
  date_checked?: string;
  observed_at?: string;
}

export interface ComponentRequirementRef extends Record<string, unknown> {
  readonly id?: string;
  readonly name?: string;
  readonly label?: string;
  readonly note?: string;
}

type RequireAtLeastOne<T> = {
  [K in keyof T]-?: Required<Pick<T, K>> & Omit<T, K>;
}[keyof T];

type PowerConsumptionContext = {
  readonly supply_voltage_v?: number;
  readonly measurement_basis?: 'typical' | 'nominal' | 'maximum' | 'minimum' | 'quiescent';
  readonly electrical_domain?: 'ac' | 'dc';
  /** Named source-defined accessories. Unspecified means unobserved, not absent. */
  readonly accessories?: Readonly<Record<string, 'present' | 'absent'>>;
};

/** Nonempty source conditions; whole-device off cannot have its display on. */
export type PowerConsumptionQualifiers =
  | RequireAtLeastOne<
      PowerConsumptionContext & {
        readonly operating_state?: 'idle' | 'standby' | 'sleep' | 'active';
        readonly display?:
          | { readonly state: 'off' }
          | { readonly state: 'on'; readonly brightness_percent?: number };
      }
    >
  | RequireAtLeastOne<
      PowerConsumptionContext & {
        readonly operating_state: 'off';
        readonly display?: { readonly state: 'off' };
      }
    >;

export type CanonicalQualifiedValue =
  | {
      readonly id: string;
      readonly target: 'thermal.operating_temperature_range_c';
      readonly value: { readonly min: number; readonly max: number };
      readonly qualifiers: {
        readonly kind: 'source_rating';
        readonly source_conditions: readonly string[];
      };
    }
  | {
      readonly id: string;
      readonly target:
        'electrical.ac_output_voltage_options_v' | 'electrical.ac_output_frequency_options_hz';
      readonly value: readonly number[];
      readonly qualifiers: {
        readonly kind: 'source_rating';
        readonly source_conditions: readonly string[];
        readonly direction: 'output';
        readonly electrical_domain: 'ac';
      };
    }
  | {
      readonly id: string;
      readonly target:
        | 'dimensions_mm.x'
        | 'dimensions_mm.y'
        | 'dimensions_mm.z'
        | 'electrical.output_current_a'
        | 'electrical.continuous_current_a'
        | 'electrical.input_current_a'
        | 'switch.contact_current_a'
        | 'electrical.transfer_current_a'
        | 'electrical.charge_current_a'
        | 'electrical.discharge_current_a'
        | 'electrical.output_voltage_v'
        | 'electrical.connected_battery_voltage_range_v'
        | 'electrical.input_voltage_v'
        | 'electrical.operating_power_w'
        | 'electrical.output_power_w'
        | 'electrical.peak_power_w'
        | 'electrical.apparent_power_va'
        | 'electrical.frequency_hz'
        | 'electrical.pv_open_circuit_voltage_v'
        | 'electrical.idle_current_a'
        | 'electrical.standby_current_a'
        | 'electrical.conditioned_consumption_w'
        | 'efficiency_fraction'
        | 'weight_kg'
        | 'electrical.nominal_voltage_v'
        | 'electrical.continuous_power_w'
        | 'electrical.rated_power_w'
        | 'battery.nominal_capacity_ah'
        | 'battery.nominal_energy_wh'
        | 'battery.charging_voltage_range_v'
        | 'battery.float_voltage_range_v';
      readonly value: number | { readonly min: number; readonly max: number };
      readonly qualifiers: {
        readonly kind: 'source_rating';
        readonly product_role?: 'battery';
        readonly electrical_domain?: 'ac' | 'dc';
        readonly direction?: 'input' | 'output';
        readonly rating_basis?:
          'maximum' | 'rated' | 'rated_maximum' | 'continuous' | 'nominal' | 'peak' | 'surge';
        readonly battery_voltage_v?: number;
        readonly measurement_basis?: 'rms';
        readonly comparison?:
          'less_than' | 'less_than_or_equal' | 'greater_than' | 'greater_than_or_equal';
        readonly source_conditions?: readonly string[];
        readonly duration?: string;
        readonly temperature_context?: string;
        readonly revision_context?: string;
      };
    }
  | {
      readonly id: string;
      readonly target: 'electrical.input_voltage_range_v';
      readonly value: { readonly min: number; readonly max: number };
      readonly qualifiers: { readonly electrical_domain: 'ac' | 'dc' };
    }
  | {
      readonly id: string;
      readonly target: 'electrical.power_consumption_w';
      readonly value: number;
      readonly qualifiers: PowerConsumptionQualifiers;
    }
  | {
      readonly id: string;
      readonly target: 'dimensions_mm';
      readonly value: { readonly x: number; readonly y: number; readonly z: number };
      readonly qualifiers: {
        readonly physical_scope: {
          readonly kind: 'physical_body';
          readonly exclusions: readonly ('connectors' | 'mounting_accessories')[];
        };
      };
    };

export interface ComponentLibraryRange {
  readonly min: number;
  readonly max: number;
}

export type ProductRole =
  | 'battery'
  | 'inverter_charger'
  | 'inverter'
  | 'charger'
  | 'dc_dc_converter'
  | 'solar_charge_controller'
  | 'fuse'
  | 'breaker'
  | 'fuse_holder'
  | 'disconnect'
  | 'busbar'
  | 'distribution_panel'
  | 'monitor'
  | 'gateway'
  | 'load'
  | 'other';

export type CapabilityType =
  | 'energy_storage'
  | 'generation'
  | 'ac_transfer'
  | 'inversion'
  | 'charging'
  | 'dc_to_dc_conversion'
  | 'solar_energy_conversion'
  | 'monitoring'
  | 'communication'
  | 'control'
  | 'distribution'
  | 'load_consumption'
  | 'other';

export type LogicalPortDomain = 'dc' | 'ac';

export type PortDirection = 'input' | 'output' | 'bidirectional';

export type TerminalFunction =
  | 'dc_input'
  | 'dc_output'
  | 'ac_input'
  | 'ac_output'
  | 'battery'
  | 'pv_input'
  | 'chassis_ground'
  | 'communication'
  | 'other';

export type TerminalPolarity =
  'positive' | 'negative' | 'neutral' | 'ground' | 'bidirectional' | 'n/a' | 'other';

export type OrientationConstraint =
  'unrestricted' | 'manufacturer_defined' | 'unknown' | OrientationConstraintSpec;

export interface ComponentLibraryElectrical {
  readonly nominal_voltage_v?: number | number[] | null;
  readonly continuous_current_a?: number | null;
  readonly continuous_input_current_a?: number | null;
  readonly continuous_output_current_a?: number | null;
  readonly peak_input_current_a?: number | null;
  readonly peak_output_current_a?: number | null;
  readonly continuous_charge_current_a?: number | null;
  readonly continuous_discharge_current_a?: number | null;
  readonly peak_discharge_current_a?: number | null;
  readonly peak_discharge_duration_s?: number | null;
  readonly continuous_power_w?: number | null;
  readonly power_consumption_w?: number | null;
  readonly apparent_power_va?: number | null;
  readonly ac_output_voltage_v?: number | number[] | null;
  readonly input_voltage_range_v?: ComponentLibraryRange | null;
  readonly output_voltage_range_v?: ComponentLibraryRange | null;
  readonly frequency_hz?: number | number[] | null;
  readonly [key: string]: unknown;
}

export interface ComponentLibraryBattery {
  readonly pure_axis_permissions?: {
    readonly version: 'battery-pure-axis-permissions.v1';
    readonly source_ref_id: string;
    readonly series?: ComponentLibraryRange | false;
    readonly parallel?: ComponentLibraryRange | false;
  };
  readonly nominal_capacity_ah?: number | null;
  /**
   * Legacy product-supplied usable Ah. It is not a calculated design-usable
   * energy result and is not consumed by battery sizing primitives.
   */
  readonly usable_capacity_ah?: number | null;
  readonly nominal_energy_wh?: number | null;
  readonly charging_voltage_range_v?: ComponentLibraryRange | null;
  readonly chemistry?: 'flooded_lead_acid' | 'agm' | 'gel' | 'lifepo4' | 'other' | null;
  readonly charge_current?: {
    readonly recommended_a?: number | null;
    readonly maximum_continuous_a?: number | null;
    readonly protection_limit_a?: number | null;
  } | null;
  readonly allowed_series_count?: ComponentLibraryRange | null;
  readonly allowed_parallel_count?: ComponentLibraryRange | null;
  readonly [key: string]: unknown;
}

export interface ComponentCapability {
  readonly id: string;
  readonly type: CapabilityType;
  /** Explicit participants constrain every owned path; absent lists require another exact relationship. */
  readonly port_ids?: readonly string[];
  readonly name?: string | null;
  readonly label?: string | null;
  readonly notes?: string | null;
  readonly [key: string]: unknown;
}

export interface ComponentLogicalPort {
  readonly pv_input_limits?: {
    readonly source_ref_id: string;
    readonly maximum_open_circuit_v?: number;
    readonly maximum_short_circuit_a?: number;
  };
  /** Verified port remains non-sinking under bounded externally applied DC voltage. */
  readonly reverse_input_blocking?: {
    readonly source_ref_id: string;
    readonly maximum_voltage_v: number;
  };
  readonly circuit_operating_envelopes?: readonly CircuitPortEnvelope[];
  readonly id: string;
  readonly domain: LogicalPortDomain;
  readonly direction: PortDirection;
  readonly voltage_v?: number | ComponentLibraryRange | null;
  readonly current_a?: number | ComponentLibraryRange | null;
  readonly power_w?: number | ComponentLibraryRange | null;
  /** Port-specific frequency prevents multi-function AC input/output ambiguity. */
  readonly frequency_hz?: number | ComponentLibraryRange | null;
  readonly constraints?: readonly ComponentElectricalConstraint[];
  readonly notes?: string | null;
  readonly [key: string]: unknown;
}

/** Qualified publication for one directed DC conversion path. */
export interface DcConversionPathRating {
  readonly source_ref_id: string;
  readonly mode: 'charge' | 'supply';
  readonly input_voltage_v: ComponentLibraryRange;
  readonly output_voltage_v: ComponentLibraryRange;
  readonly maximum_input_a: number;
  readonly maximum_input_w: number;
  readonly maximum_output_a: number;
  readonly maximum_output_w: number;
  readonly efficiency_fraction: number;
  readonly ambient_c?: ComponentLibraryRange;
  readonly additional_conditions?: readonly string[];
  readonly attribute_conditions?: Readonly<
    Partial<
      Record<
        DcConversionDuty,
        import('./published-rating-applicability.js').PublishedAmbientConditions
      >
    >
  >;
}

export type DcConversionDuty =
  | 'maximum_input_a'
  | 'maximum_input_w'
  | 'maximum_output_a'
  | 'maximum_output_w'
  | 'efficiency_fraction';

export interface ComponentPowerPath {
  readonly id: string;
  readonly capability_id: string;
  readonly from_port: string;
  readonly to_port: string;
  readonly dc_conversion?: DcConversionPathRating;
  /** Explicit source assertion; omission is unknown, never non-isolated. */
  readonly isolated?: boolean;
}

/** A directed canonical path establishes participants when no list was supplied.
 * An explicit list is binding authority and cannot be overridden by that path.
 */
export const capabilityAllowsPathParticipants = (
  capability: ComponentCapability,
  path: ComponentPowerPath,
): boolean =>
  capability.port_ids === undefined ||
  (capability.port_ids.includes(path.from_port) && capability.port_ids.includes(path.to_port));

export interface ComponentConnectionPoint {
  readonly dc_mating?: import('./pv-mating-assembly.js').DcMatingInterface;
  readonly connection_kind?: 'cartridge_contact' | 'field_conductor_terminal' | 'mating_connector';
  readonly termination_rating?: TerminalRating;
  readonly id: string;
  readonly port_id?: string | null;
  readonly notes?: string | null;
  readonly terminal_assignment?: PublishedTerminalAssignment;
}

export type ConductiveParticipantKind = 'port' | 'connection_point';

export interface ComponentConductiveParticipant {
  readonly kind: ConductiveParticipantKind;
  readonly id: string;
}

export interface ComponentConductiveRelationship {
  readonly id: string;
  readonly participants: readonly ComponentConductiveParticipant[];
  readonly constraints?: readonly ComponentElectricalConstraint[];
  readonly interruption_capabilities?: readonly ComponentInterruptionCapability[];
  readonly notes?: string | null;
}

export type ComponentInterruptionCapabilityKind =
  'load_current_switching' | 'fault_current_interrupting';

export interface ComponentInterruptionCapability {
  readonly id: string;
  readonly kind: ComponentInterruptionCapabilityKind;
  readonly domain: 'dc' | 'ac';
  readonly voltage?: number | ComponentLibraryRange | null;
  readonly current?: number | ComponentLibraryRange | null;
  readonly notes?: string | null;
}

export type ComponentElectricalConstraintKind =
  | 'absolute_maximum'
  | 'absolute_minimum'
  | 'operating_range'
  | 'startup_threshold'
  | 'shutdown_threshold'
  | 'recommended_range'
  | 'relational_headroom'
  | 'nominal_design'
  | 'nominal'
  | 'recovery_hysteresis'
  | 'continuous_rating';

export interface ComponentElectricalConstraint {
  readonly id: string;
  readonly kind: ComponentElectricalConstraintKind;
  readonly quantity: 'voltage' | 'current' | 'power';
  readonly unit: 'V' | 'A' | 'W';
  readonly domain?: 'dc' | 'ac';
  readonly basis?: 'open_circuit' | 'short_circuit' | 'operating';
  readonly value?: number;
  readonly range?: { readonly min: number; readonly max: number };
  readonly reference?: {
    readonly port_id: string;
    readonly relation: 'greater_than_or_equal' | 'less_than_or_equal';
    readonly offset: number;
  };
  readonly conditions?: readonly {
    readonly path: string;
    readonly equals?: unknown;
    readonly reference?: {
      readonly constraint_id: string;
      readonly relation: 'nominal';
    };
  }[];
  readonly recovery?: {
    readonly constraint_id: string;
    readonly event: string;
    readonly relation: 'greater_than_or_equal' | 'less_than_or_equal';
    readonly offset: number;
  };
  readonly notes?: string | null;
}

export interface ComponentSwitchingConfiguration {
  readonly id: string;
  readonly active_relationship_ids: readonly string[];
  readonly label?: string | null;
  readonly notes?: string | null;
}

export interface ComponentSwitching {
  readonly controlled_relationship_ids: readonly string[];
  readonly configurations: readonly ComponentSwitchingConfiguration[];
  readonly notes?: string | null;
}

export type ComponentProtectionApplication = 'external_circuit' | 'internal_device';
export type ComponentProtectionFunction = 'overcurrent';
export type ComponentProtectionTargetKind = 'conductive_relationship' | 'connection_point' | 'port';

export interface ComponentProtectionTarget {
  readonly kind: ComponentProtectionTargetKind;
  readonly id: string;
}

export interface ComponentProtectionInstance {
  readonly id: string;
  readonly application: ComponentProtectionApplication;
  readonly function: ComponentProtectionFunction;
  readonly target?: ComponentProtectionTarget;
  readonly notes?: string | null;
}

export interface ComponentProtection {
  readonly instances: readonly ComponentProtectionInstance[];
  readonly notes?: string | null;
}

export type ComponentMeasurementQuantity = 'current' | 'voltage';
export type ComponentMeasurementTargetKind =
  'conductive_relationship' | 'connection_point' | 'port';

export interface ComponentMeasurementTarget {
  readonly kind: ComponentMeasurementTargetKind;
  readonly id: string;
}

export interface ComponentMeasurementInstance {
  readonly id: string;
  readonly quantity: ComponentMeasurementQuantity;
  readonly target: ComponentMeasurementTarget;
  readonly notes?: string | null;
}

export interface ComponentMeasurement {
  readonly instances: readonly ComponentMeasurementInstance[];
  readonly notes?: string | null;
}

export interface ComponentLibraryTerminal {
  readonly id?: string;
  readonly function: TerminalFunction;
  readonly type?: string | null;
  readonly designation?: string | null;
  readonly polarity?: TerminalPolarity | null;
  readonly notes?: string | null;
  readonly [key: string]: unknown;
}

export type ComponentInteractionEndpointKind = 'communication' | 'control' | 'sensing';

export interface ComponentInteractionEndpoint {
  readonly id: string;
  readonly kind: ComponentInteractionEndpointKind;
  readonly notes?: string | null;
}

export interface ComponentPhysicalConnector {
  readonly id: string;
  readonly designation?: string | null;
  readonly type?: string | null;
  readonly notes?: string | null;
}

export type ComponentPhysicalConnectorAssociationTargetKind =
  'interaction_endpoint' | 'terminal' | 'connection_point' | 'port';

export interface ComponentPhysicalConnectorAssociation {
  readonly id: string;
  readonly connector_id: string;
  readonly target: {
    readonly kind: ComponentPhysicalConnectorAssociationTargetKind;
    readonly id: string;
  };
  readonly notes?: string | null;
}

export interface ComponentLibraryServiceClearancesMm {
  /** Legacy directional keys are retained for compatibility; geometry uses local face keys. */
  readonly front?: number | null;
  readonly rear?: number | null;
  readonly left?: number | null;
  readonly right?: number | null;
  readonly top?: number | null;
  readonly bottom?: number | null;
  readonly x_min?: number | null;
  readonly x_max?: number | null;
  readonly y_min?: number | null;
  readonly y_max?: number | null;
  readonly z_min?: number | null;
  readonly z_max?: number | null;
  readonly [key: string]: unknown;
}

export interface ComponentLibraryAdvisoryState {
  readonly status?: 'none' | AdvisoryStatus;
  readonly recommendation_effect?: RecommendationEffect;
  readonly summary?: string;
  readonly source_refs?: readonly ComponentLibrarySourceRef[];
  readonly [key: string]: unknown;
}

export interface ComponentLibraryAdvisoryReference extends Record<string, unknown> {
  readonly id?: string;
  readonly title?: string;
  readonly type?: string;
  readonly uri?: string;
  readonly url?: string;
  readonly source_type?: string;
  readonly summary?: string;
}

export interface ComponentLibraryRecord {
  /** A current view can only withhold use. Its complete content participates
   * in the selection / installed snapshot, independently of past approval. */
  readonly evidence_reconciliation?: {
    version: 'publication-scope.v1';
    digest: string;
    holds: ((
      | { fact_id: string; withheld_quantity?: never }
      | { fact_id?: never; withheld_quantity: string }
    ) & { reasons: string[]; nominal_v?: number; solar_only?: true; scope?: Applicability })[];
  };
  readonly integral_source_protection?: readonly IntegralSourceProtection[];
  readonly conditional_engineering?: ConditionalEngineering;
  readonly operating_exclusion_controls?: readonly import('./circuit-demand-evidence.js').OperatingExclusionControl[];
  readonly circuit_protection?: CircuitProtectionSpecification;
  readonly tested_dc_protection_combinations?: readonly import('./tested-dc-protection-combination.js').TestedDcProtectionCombination[];
  readonly engineering_profile?: EngineeringProfile;
  /** Explicit reviewed negative assertions, independent of an incomplete positive list. */
  readonly unsupported_capabilities?: readonly CapabilityType[];
  /** Published manufacturer revision only; never a project digest, retrieval date or ingestion revision. */
  readonly manufacturer_revision?: string | null;
  readonly qualified_values?: readonly CanonicalQualifiedValue[];
  readonly id: string;
  readonly manufacturer: string;
  readonly model: string;
  readonly part_number?: string | null;
  readonly product_role?: ProductRole | null;
  readonly capabilities?: readonly ComponentCapability[];
  readonly ports?: readonly ComponentLogicalPort[];
  readonly power_paths?: readonly ComponentPowerPath[];
  readonly connection_points?: readonly ComponentConnectionPoint[];
  readonly physical_connection_model?: PhysicalConnectionModel;
  readonly ac_equipment?: import('./ac-design-contracts.js').AcEquipmentProfile;
  readonly battery_discharge_service?: import('./ac-design-contracts.js').BatteryDischargeService;
  readonly conductive_relationships?: readonly ComponentConductiveRelationship[];
  readonly switching?: ComponentSwitching | null;
  readonly protection?: ComponentProtection | null;
  readonly measurement?: ComponentMeasurement | null;
  readonly category?: string;
  readonly product_family?: string | null;
  readonly verification_status: ComponentVerificationStatus;
  readonly source_type?: string | null;
  readonly source_refs?: readonly ComponentLibrarySourceRef[];
  readonly electrical?: ComponentLibraryElectrical | null;
  readonly battery?: ComponentLibraryBattery | null;
  readonly efficiency_fraction?: number | null;
  readonly terminals?: readonly ComponentLibraryTerminal[];
  readonly dimensions_mm?: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  } | null;
  readonly weight_kg?: number | null;
  readonly service_clearances_mm?: ComponentLibraryServiceClearancesMm | null;
  readonly orientation_constraint?: OrientationConstraint | null;
  readonly installation_requirements?: import('./practical-installation-contracts.js').EquipmentInstallationPublication;
  readonly interfaces?: readonly string[];
  readonly interaction_endpoints?: readonly ComponentInteractionEndpoint[];
  readonly physical_connectors?: readonly ComponentPhysicalConnector[];
  readonly preterminated_dc_cable?: import('./pv-mating-assembly.js').PreterminatedDcCable;
  readonly physical_connector_associations?: readonly ComponentPhysicalConnectorAssociation[];
  readonly required_accessories?: ReadonlyArray<string | ComponentRequirementRef>;
  readonly required_converters?: ReadonlyArray<string | ComponentRequirementRef>;
  readonly advisory_refs?: readonly ComponentLibraryAdvisoryReference[];
  readonly [key: string]: unknown;
}

export interface CompatibilityCheckResult {
  readonly status: CompatibilityStatus;
  readonly required: boolean;
  readonly reasons: readonly string[];
  readonly explanation: string;
}

export interface AdvisoryEvaluationResult {
  readonly status: 'none' | AdvisoryStatus;
  readonly recommendation_effect: RecommendationEffect;
  readonly can_recommend: boolean;
  readonly reasons: readonly string[];
  readonly explanation: string;
}

export interface ComponentCompatibilityEvaluationInput {
  readonly systemVoltageV?: number;
  readonly outputVoltageV?: number;
  readonly requiredCurrentA?: number;
  readonly requiredPowerW?: number;
  readonly requiredApparentPowerVa?: number;
  readonly requiredInterfaces?: readonly string[];
  readonly installedAccessories?: readonly string[];
  readonly installedConverters?: readonly string[];
  readonly installationEnvelopeMm?: {
    readonly x?: number;
    readonly y?: number;
    readonly z?: number;
  } | null;
  /** Available installation space; it is not a component-derived envelope. */
  readonly installedEnvelopeMm?: BodyEnvelopeMm | RequiredEnvelopeMm | null;
  readonly maxWeightKg?: number;
  readonly requiredChecks?: readonly CompatibilityCheckName[];
  readonly advisoryEvaluation?: ComponentLibraryAdvisoryState | null;
}

export interface ComponentCompatibilityResult {
  readonly status: CompatibilityStatus;
  readonly overall: {
    readonly status: CompatibilityStatus;
    readonly reasons: readonly string[];
    readonly explanation: string;
  };
  readonly checks: Record<string, CompatibilityCheckResult>;
  readonly reasons: readonly string[];
  readonly explanations: readonly string[];
  readonly advisory: AdvisoryEvaluationResult;
}

const componentSchemaData = componentSchema as Record<string, unknown>;
type JsonSchemaValidator = ((value: unknown) => boolean) & {
  errors?: Array<{ instancePath?: string; message?: string }>;
};

const AjvCtor = Ajv2020 as unknown as new (options?: Record<string, unknown>) => {
  compile: (schema: unknown) => JsonSchemaValidator;
};
const ajv = new AjvCtor({ allErrors: true, strict: false, allowUnionTypes: true });
const registerFormats = addFormats as unknown as (instance: {
  addFormat?: (...args: unknown[]) => void;
}) => void;
registerFormats(ajv as unknown as { addFormat?: (...args: unknown[]) => void });
const validateComponentSchema = ajv.compile(componentSchemaData);

const materializeRange = (value: unknown): ComponentLibraryRange | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object' && value !== null) {
    const candidate = value as Record<string, unknown>;
    const min = candidate.min;
    const max = candidate.max;
    if (typeof min === 'number' && typeof max === 'number') {
      return { min, max };
    }
  }
  if (Array.isArray(value) && value.length >= 2) {
    const min = Number(value[0]);
    const max = Number(value[1]);
    if (Number.isFinite(min) && Number.isFinite(max)) return { min, max };
  }
  return null;
};

const normalizeVoltageSet = (value: unknown): number[] => {
  if (typeof value === 'number' && Number.isFinite(value)) return [value];
  if (Array.isArray(value)) {
    const numbers = value.map((entry) => Number(entry)).filter((entry) => Number.isFinite(entry));
    return numbers;
  }
  return [];
};

const normalizeTextList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
};

const normalizeRequirementToken = (value: unknown): string => {
  if (typeof value === 'string') return normalizeToken(value);
  if (typeof value === 'object' && value !== null) {
    const candidate = value as Record<string, unknown>;
    const idValue = typeof candidate.id === 'string' ? candidate.id : '';
    return normalizeToken(idValue);
  }
  return '';
};

const normalizeRequirementList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(normalizeRequirementToken).filter((item) => item.length > 0))];
};

const normalizeToken = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

const toNameList = (values: readonly string[] | undefined): readonly string[] => values ?? [];

const componentCapabilityTypes: readonly CapabilityType[] = [
  'energy_storage',
  'generation',
  'inversion',
  'charging',
  'dc_to_dc_conversion',
  'solar_energy_conversion',
  'ac_transfer',
  'monitoring',
  'communication',
  'control',
  'distribution',
  'load_consumption',
  'other',
] as const;

const componentElectricalDomains: readonly LogicalPortDomain[] = ['dc', 'ac'] as const;
const componentPortDirections: readonly PortDirection[] = [
  'input',
  'output',
  'bidirectional',
] as const;

const validateOptionalRangeValue = (
  path: string,
  value: unknown,
  messageSink: (path: string, message: string) => void,
) => {
  if (value === null || value === undefined) return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      messageSink(path, 'must be a finite number greater than or equal to 0');
    }
    return;
  }
  if (typeof value === 'object') {
    const range = value as Record<string, unknown>;
    const minValue = range.min;
    const maxValue = range.max;
    if (typeof minValue !== 'number' || !Number.isFinite(minValue) || minValue < 0) {
      messageSink(`${path}.min`, 'must be a finite number greater than or equal to 0');
    }
    if (typeof maxValue !== 'number' || !Number.isFinite(maxValue) || maxValue < 0) {
      messageSink(`${path}.max`, 'must be a finite number greater than or equal to 0');
    }
    if (
      typeof minValue === 'number' &&
      typeof maxValue === 'number' &&
      Number.isFinite(minValue) &&
      Number.isFinite(maxValue) &&
      minValue > maxValue
    ) {
      messageSink(path, 'min must be less than or equal to max');
    }
    return;
  }
  messageSink(path, 'must be a finite number, a {min,max} range, or null');
};

const inferRequiredChecks = (
  component: ComponentLibraryRecord,
  context: ComponentCompatibilityEvaluationInput,
): readonly CompatibilityCheckName[] => {
  if (context.requiredChecks && context.requiredChecks.length > 0) {
    return context.requiredChecks;
  }

  const inferred = new Set<CompatibilityCheckName>();

  if (
    typeof context.systemVoltageV === 'number' ||
    typeof context.outputVoltageV === 'number' ||
    context.requiredChecks?.includes('voltage')
  ) {
    inferred.add('voltage');
  }

  if (typeof context.requiredCurrentA === 'number' || context.requiredChecks?.includes('current')) {
    inferred.add('current');
  }

  if (
    typeof context.requiredPowerW === 'number' ||
    typeof context.requiredApparentPowerVa === 'number' ||
    context.requiredChecks?.includes('power')
  ) {
    inferred.add('power');
  }

  if (
    (context.requiredInterfaces?.length ?? 0) > 0 ||
    context.requiredChecks?.includes('interface')
  ) {
    inferred.add('interface');
  }

  if (
    (context.installationEnvelopeMm !== undefined && context.installationEnvelopeMm !== null) ||
    context.requiredChecks?.includes('fit')
  ) {
    inferred.add('fit');
  }

  if (typeof context.maxWeightKg === 'number' || context.requiredChecks?.includes('weight')) {
    inferred.add('weight');
  }

  const hasAccessoryRequirements =
    normalizeRequirementList(component.required_accessories).length > 0;
  if (
    (hasAccessoryRequirements &&
      (context.installedAccessories !== undefined ||
        context.requiredChecks?.includes('accessory'))) ||
    context.requiredChecks?.includes('accessory')
  ) {
    inferred.add('accessory');
  }

  const hasConverterRequirements =
    normalizeRequirementList(component.required_converters).length > 0;
  if (
    (hasConverterRequirements &&
      (context.installedConverters !== undefined ||
        context.requiredChecks?.includes('converter'))) ||
    context.requiredChecks?.includes('converter')
  ) {
    inferred.add('converter');
  }

  return [...inferred];
};

const validateEngineeringConstraints = (input: unknown): readonly string[] => {
  if (input === null || typeof input !== 'object') {
    return [];
  }

  const record = input as Record<string, unknown>;
  const messages: string[] = [];
  const addMessage = (path: string, message: string) => {
    messages.push(`${path}: ${message}`);
  };

  const validateFiniteNonNegative = (path: string, value: unknown) => {
    if (value === null || value === undefined) return;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      addMessage(path, 'must be a finite number greater than or equal to 0');
    }
  };

  const validatePositiveRange = (path: string, value: unknown) => {
    const range = value as Record<string, unknown> | null | undefined;
    if (range === null || range === undefined) return;
    if (typeof range !== 'object') {
      addMessage(path, 'must be an object with min and max values');
      return;
    }
    const minValue = range.min;
    const maxValue = range.max;
    if (typeof minValue !== 'number' || !Number.isFinite(minValue) || minValue <= 0) {
      addMessage(`${path}.min`, 'must be a finite positive number');
    }
    if (typeof maxValue !== 'number' || !Number.isFinite(maxValue) || maxValue <= 0) {
      addMessage(`${path}.max`, 'must be a finite positive number');
    }
    if (
      typeof minValue === 'number' &&
      typeof maxValue === 'number' &&
      Number.isFinite(minValue) &&
      Number.isFinite(maxValue) &&
      minValue > maxValue
    ) {
      addMessage(path, 'min must be less than or equal to max');
    }
  };

  const electrical = record.electrical;
  if (electrical !== null && electrical !== undefined && typeof electrical === 'object') {
    const electricalRecord = electrical as Record<string, unknown>;
    validatePositiveRange(
      'electrical.input_voltage_range_v',
      electricalRecord.input_voltage_range_v,
    );
    validatePositiveRange(
      'electrical.output_voltage_range_v',
      electricalRecord.output_voltage_range_v,
    );
    validateFiniteNonNegative(
      'electrical.continuous_current_a',
      electricalRecord.continuous_current_a,
    );
    validateFiniteNonNegative('electrical.continuous_power_w', electricalRecord.continuous_power_w);
    validateFiniteNonNegative(
      'electrical.power_consumption_w',
      electricalRecord.power_consumption_w,
    );
    validateFiniteNonNegative('electrical.apparent_power_va', electricalRecord.apparent_power_va);
    const nominalVoltage = electricalRecord.nominal_voltage_v;
    if (Array.isArray(nominalVoltage)) {
      nominalVoltage.forEach((value, index) => {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
          addMessage(
            `electrical.nominal_voltage_v[${index}]`,
            'must be a finite number greater than or equal to 0',
          );
        }
      });
    } else {
      validateFiniteNonNegative('electrical.nominal_voltage_v', nominalVoltage);
    }
    const outputVoltage = electricalRecord.ac_output_voltage_v;
    if (Array.isArray(outputVoltage)) {
      outputVoltage.forEach((value, index) => {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
          addMessage(
            `electrical.ac_output_voltage_v[${index}]`,
            'must be a finite number greater than or equal to 0',
          );
        }
      });
    } else {
      validateFiniteNonNegative('electrical.ac_output_voltage_v', outputVoltage);
    }
  }

  if (Array.isArray(record.qualified_values)) {
    const ids = new Set<unknown>();
    for (const raw of record.qualified_values) {
      if (!raw || typeof raw !== 'object') continue;
      const entry = raw as CanonicalQualifiedValue;
      if (ids.has(entry.id)) addMessage('qualified_values', 'duplicate qualified-value ID');
      ids.add(entry.id);
      if ('kind' in entry.qualifiers && entry.qualifiers.kind === 'source_rating') {
        if (typeof entry.value === 'number')
          validateFiniteNonNegative('qualified_values.value', entry.value);
        else if (
          'min' in entry.value &&
          (!Number.isFinite(entry.value.min) ||
            !Number.isFinite(entry.value.max) ||
            entry.value.min > entry.value.max)
        )
          addMessage('qualified_values', 'source-rating range is invalid');
      }
      if (
        (entry.target === 'electrical.ac_output_voltage_options_v' ||
          entry.target === 'electrical.ac_output_frequency_options_hz') &&
        !entry.value.every((member) => Number.isFinite(member) && member > 0)
      )
        addMessage('qualified_values', 'output options must be finite and positive');
      if (entry.target === 'electrical.power_consumption_w') {
        validateFiniteNonNegative('qualified_values.value', entry.value);
        const supply = entry.qualifiers?.supply_voltage_v;
        if (supply !== undefined && (!Number.isFinite(supply) || supply <= 0))
          addMessage('qualified_values', 'supply voltage must be finite and positive');
        const brightness =
          entry.qualifiers?.display?.state === 'on'
            ? entry.qualifiers.display.brightness_percent
            : undefined;
        if (brightness !== undefined && !Number.isFinite(brightness))
          addMessage('qualified_values', 'brightness must be finite');
      }
      if (
        entry.target === 'electrical.input_voltage_range_v' &&
        entry.value?.min > entry.value?.max
      )
        addMessage('qualified_values', 'range min must not exceed max');
    }
  }
  const dimensions = record.dimensions_mm;
  if (dimensions !== null && dimensions !== undefined && typeof dimensions === 'object') {
    const dimensionsRecord = dimensions as Record<string, unknown>;
    for (const axis of ['x', 'y', 'z'] as const) {
      const value = dimensionsRecord[axis];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        addMessage(`dimensions_mm.${axis}`, 'must be a finite number greater than or equal to 0');
      }
    }
  }

  validateFiniteNonNegative('weight_kg', record.weight_kg);

  if (
    typeof record.product_role === 'string' &&
    ![
      'battery',
      'inverter_charger',
      'inverter',
      'charger',
      'dc_dc_converter',
      'solar_charge_controller',
      'fuse',
      'breaker',
      'fuse_holder',
      'disconnect',
      'busbar',
      'distribution_panel',
      'monitor',
      'gateway',
      'load',
      'other',
    ].includes(record.product_role)
  ) {
    addMessage('product_role', 'must be one of the supported product role values');
  }

  if (Array.isArray(record.capabilities)) {
    const seenCapabilityIds = new Set<string>();
    record.capabilities.forEach((capability, index) => {
      if (capability === null || typeof capability !== 'object') {
        addMessage(`capabilities[${index}]`, 'must be an object');
        return;
      }
      const capRecord = capability as Record<string, unknown>;
      const capabilityId = capRecord.id;
      if (typeof capabilityId !== 'string' || capabilityId.length === 0) {
        addMessage(`capabilities[${index}].id`, 'must be a non-empty string');
      } else if (seenCapabilityIds.has(capabilityId)) {
        addMessage(`capabilities[${index}].id`, `duplicate capability ID '${capabilityId}'`);
      } else {
        seenCapabilityIds.add(capabilityId);
      }
      const capabilityType = capRecord.type;
      if (
        typeof capabilityType !== 'string' ||
        !componentCapabilityTypes.includes(capabilityType as CapabilityType)
      ) {
        addMessage(
          `capabilities[${index}].type`,
          'must be one of energy_storage, inversion, ac_transfer, charging, dc_to_dc_conversion, solar_energy_conversion, monitoring, communication, control, distribution, load_consumption, or other',
        );
      }
      if (
        capRecord.name !== undefined &&
        capRecord.name !== null &&
        typeof capRecord.name !== 'string'
      ) {
        addMessage(`capabilities[${index}].name`, 'must be a string or null');
      }
      if (
        capRecord.label !== undefined &&
        capRecord.label !== null &&
        typeof capRecord.label !== 'string'
      ) {
        addMessage(`capabilities[${index}].label`, 'must be a string or null');
      }
      if (
        capRecord.notes !== undefined &&
        capRecord.notes !== null &&
        typeof capRecord.notes !== 'string'
      ) {
        addMessage(`capabilities[${index}].notes`, 'must be a string or null');
      }
    });
  }

  if (Array.isArray(record.ports)) {
    const seenPortIds = new Set<string>();
    record.ports.forEach((port, index) => {
      if (port === null || typeof port !== 'object') {
        addMessage(`ports[${index}]`, 'must be an object');
        return;
      }
      const portRecord = port as Record<string, unknown>;
      const portId = portRecord.id;
      if (typeof portId !== 'string' || portId.length === 0) {
        addMessage(`ports[${index}].id`, 'must be a non-empty string');
      } else if (seenPortIds.has(portId)) {
        addMessage(`ports[${index}].id`, `duplicate port ID '${portId}'`);
      } else {
        seenPortIds.add(portId);
      }
      const domain = portRecord.domain;
      if (
        typeof domain !== 'string' ||
        !componentElectricalDomains.includes(domain as LogicalPortDomain)
      ) {
        addMessage(`ports[${index}].domain`, 'must be one of dc or ac');
      }
      const direction = portRecord.direction;
      if (
        typeof direction !== 'string' ||
        !componentPortDirections.includes(direction as PortDirection)
      ) {
        addMessage(`ports[${index}].direction`, 'must be one of input, output, or bidirectional');
      }
      validateOptionalRangeValue(`ports[${index}].voltage_v`, portRecord.voltage_v, addMessage);
      validateOptionalRangeValue(`ports[${index}].current_a`, portRecord.current_a, addMessage);
      validateOptionalRangeValue(`ports[${index}].power_w`, portRecord.power_w, addMessage);
      validateOptionalRangeValue(
        `ports[${index}].frequency_hz`,
        portRecord.frequency_hz,
        addMessage,
      );
      if (
        portRecord.notes !== undefined &&
        portRecord.notes !== null &&
        typeof portRecord.notes !== 'string'
      ) {
        addMessage(`ports[${index}].notes`, 'must be a string or null');
      }
    });
  }

  if (Array.isArray(record.power_paths)) {
    const capabilityIds = new Set(
      Array.isArray(record.capabilities)
        ? record.capabilities.flatMap((capability) => {
            if (capability === null || typeof capability !== 'object') return [];
            const id = (capability as Record<string, unknown>).id;
            return typeof id === 'string' ? [id] : [];
          })
        : [],
    );
    const portsById = new Map(
      Array.isArray(record.ports)
        ? record.ports.flatMap((port) => {
            if (port === null || typeof port !== 'object') return [];
            const portRecord = port as Record<string, unknown>;
            const id = portRecord.id;
            const direction = portRecord.direction;
            return typeof id === 'string' && typeof direction === 'string'
              ? [[id, direction] as const]
              : [];
          })
        : [],
    );
    const seenPowerPathIds = new Set<string>();

    record.power_paths.forEach((powerPath, index) => {
      if (powerPath === null || typeof powerPath !== 'object') return;
      const pathRecord = powerPath as Record<string, unknown>;
      const pathId = pathRecord.id;
      const capabilityId = pathRecord.capability_id;
      const fromPort = pathRecord.from_port;
      const toPort = pathRecord.to_port;

      if (typeof pathId === 'string') {
        if (seenPowerPathIds.has(pathId)) {
          addMessage(`power_paths[${index}].id`, `duplicate power path ID '${pathId}'`);
        }
        seenPowerPathIds.add(pathId);
      }
      if (typeof capabilityId === 'string' && !capabilityIds.has(capabilityId)) {
        addMessage(
          `power_paths[${index}].capability_id`,
          `must reference an existing capability ID '${capabilityId}'`,
        );
      }
      const fromDirection = typeof fromPort === 'string' ? portsById.get(fromPort) : undefined;
      if (typeof fromPort === 'string' && !fromDirection) {
        addMessage(
          `power_paths[${index}].from_port`,
          `must reference an existing port ID '${fromPort}'`,
        );
      } else if (fromDirection === 'output') {
        addMessage(
          `power_paths[${index}].from_port`,
          'must reference an input or bidirectional port',
        );
      }
      const toDirection = typeof toPort === 'string' ? portsById.get(toPort) : undefined;
      if (typeof toPort === 'string' && !toDirection) {
        addMessage(
          `power_paths[${index}].to_port`,
          `must reference an existing port ID '${toPort}'`,
        );
      } else if (toDirection === 'input') {
        addMessage(
          `power_paths[${index}].to_port`,
          'must reference an output or bidirectional port',
        );
      }
      if (typeof fromPort === 'string' && fromPort === toPort) {
        addMessage(`power_paths[${index}]`, 'from_port and to_port must be different');
      }
    });
  }

  if (
    record.product_family !== null &&
    record.product_family !== undefined &&
    typeof record.product_family !== 'string'
  ) {
    addMessage('product_family', 'must be a string or null');
  }

  if (record.efficiency_fraction !== null && record.efficiency_fraction !== undefined) {
    if (
      typeof record.efficiency_fraction !== 'number' ||
      !Number.isFinite(record.efficiency_fraction) ||
      record.efficiency_fraction <= 0 ||
      record.efficiency_fraction > 1
    ) {
      addMessage(
        'efficiency_fraction',
        'must be a finite number greater than 0 and less than or equal to 1',
      );
    }
  }

  if ('clearances_mm' in record) {
    addMessage('clearances_mm', 'legacy field removed; use service_clearances_mm');
  }

  const serviceClearances = record.service_clearances_mm;
  if (
    serviceClearances !== null &&
    serviceClearances !== undefined &&
    typeof serviceClearances === 'object'
  ) {
    const serviceRecord = serviceClearances as Record<string, unknown>;
    for (const axis of ['front', 'rear', 'left', 'right', 'top', 'bottom'] as const) {
      const value = serviceRecord[axis];
      if (value !== undefined && value !== null) {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
          addMessage(
            `service_clearances_mm.${axis}`,
            'must be a finite number greater than or equal to 0',
          );
        }
      }
    }
  }

  if (
    typeof record.orientation_constraint === 'string' &&
    !['unrestricted', 'manufacturer_defined', 'unknown'].includes(record.orientation_constraint)
  ) {
    addMessage(
      'orientation_constraint',
      'must be one of unrestricted, manufacturer_defined, or unknown',
    );
  }
  if (
    record.orientation_constraint !== null &&
    record.orientation_constraint !== undefined &&
    typeof record.orientation_constraint === 'object'
  ) {
    const constraint = record.orientation_constraint as Record<string, unknown>;
    validateOrientationConstraint(constraint).forEach((constraintIssue) =>
      addMessage(constraintIssue.path, constraintIssue.message),
    );
  }

  const battery = record.battery;
  if (battery !== null && battery !== undefined && typeof battery === 'object') {
    const batteryRecord = battery as Record<string, unknown>;
    for (const key of ['nominal_capacity_ah', 'usable_capacity_ah', 'nominal_energy_wh'] as const) {
      validateFiniteNonNegative(`battery.${key}`, batteryRecord[key]);
    }
    const validateCountRange = (path: string, value: unknown) => {
      const range = value as Record<string, unknown> | null | undefined;
      if (range === null || range === undefined) return;
      if (typeof range !== 'object') {
        addMessage(path, 'must be an object with min and max values');
        return;
      }
      const minValue = range.min;
      const maxValue = range.max;
      if (typeof minValue !== 'number' || !Number.isInteger(minValue) || minValue < 1) {
        addMessage(`${path}.min`, 'must be an integer greater than or equal to 1');
      }
      if (typeof maxValue !== 'number' || !Number.isInteger(maxValue) || maxValue < 1) {
        addMessage(`${path}.max`, 'must be an integer greater than or equal to 1');
      }
      if (
        typeof minValue === 'number' &&
        typeof maxValue === 'number' &&
        Number.isFinite(minValue) &&
        Number.isFinite(maxValue) &&
        minValue > maxValue
      ) {
        addMessage(path, 'min must be less than or equal to max');
      }
    };
    validateCountRange('battery.allowed_series_count', batteryRecord.allowed_series_count);
    validateCountRange('battery.allowed_parallel_count', batteryRecord.allowed_parallel_count);
    const pure = (battery as ComponentLibraryBattery).pure_axis_permissions;
    if (pure && typeof pure === 'object') {
      if (pure.series !== false)
        validateCountRange('battery.pure_axis_permissions.series', pure.series);
      if (pure.parallel !== false)
        validateCountRange('battery.pure_axis_permissions.parallel', pure.parallel);
      const existingAssembly = (
        record.engineering_profile as ComponentLibraryRecord['engineering_profile']
      )?.battery_operating;
      if (
        record.product_role !== 'battery' ||
        !Array.isArray(record.source_refs) ||
        !record.source_refs.some((ref) => ref.id === pure.source_ref_id) ||
        (record.conditional_engineering as ComponentLibraryRecord['conditional_engineering'])
          ?.kind === 'battery_bank' ||
        existingAssembly?.series_permission !== undefined ||
        existingAssembly?.parallel_permission !== undefined ||
        batteryRecord.allowed_series_count != null ||
        batteryRecord.allowed_parallel_count != null
      )
        addMessage(
          'battery.pure_axis_permissions',
          'requires exact battery source evidence and unambiguous assembly permission',
        );
    }
    if (
      batteryRecord.chemistry !== undefined &&
      batteryRecord.chemistry !== null &&
      !['flooded_lead_acid', 'agm', 'gel', 'lifepo4', 'other'].includes(
        batteryRecord.chemistry as string,
      )
    ) {
      addMessage('battery.chemistry', 'must use the supported chemistry vocabulary');
    }
    if (batteryRecord.charge_current !== undefined && batteryRecord.charge_current !== null) {
      if (typeof batteryRecord.charge_current !== 'object') {
        addMessage('battery.charge_current', 'must be an object or null');
      } else {
        const chargeCurrent = batteryRecord.charge_current as Record<string, unknown>;
        for (const field of ['recommended_a', 'maximum_continuous_a', 'protection_limit_a']) {
          validateFiniteNonNegative(`battery.charge_current.${field}`, chargeCurrent[field]);
        }
      }
    }
    if ('bms_limits' in batteryRecord) {
      addMessage('battery.bms_limits', 'legacy field removed; use electrical current-limit fields');
    }
  }

  const terminals = record.terminals;
  if (Array.isArray(terminals)) {
    const terminalIds = new Set<string>();
    terminals.forEach((terminal, index) => {
      if (terminal === null || typeof terminal !== 'object') {
        addMessage(`terminals[${index}]`, 'must be an object');
        return;
      }
      const terminalRecord = terminal as Record<string, unknown>;
      if (
        terminalRecord.id !== undefined &&
        (typeof terminalRecord.id !== 'string' || terminalRecord.id.length === 0)
      ) {
        addMessage(`terminals[${index}].id`, 'must be a non-empty string when provided');
      } else if (typeof terminalRecord.id === 'string') {
        if (terminalIds.has(terminalRecord.id)) {
          addMessage(`terminals[${index}].id`, `duplicates terminal ID '${terminalRecord.id}'`);
        }
        terminalIds.add(terminalRecord.id);
      }
      const functionValue = terminalRecord.function;
      if (
        typeof functionValue !== 'string' ||
        ![
          'dc_input',
          'dc_output',
          'ac_input',
          'ac_output',
          'battery',
          'pv_input',
          'chassis_ground',
          'communication',
          'other',
        ].includes(functionValue)
      ) {
        addMessage(
          `terminals[${index}].function`,
          'must be one of dc_input, dc_output, ac_input, ac_output, battery, pv_input, chassis_ground, communication, or other',
        );
      }
      if (
        terminalRecord.type !== undefined &&
        terminalRecord.type !== null &&
        typeof terminalRecord.type !== 'string'
      ) {
        addMessage(`terminals[${index}].type`, 'must be a string or null');
      }
      if (
        terminalRecord.designation !== undefined &&
        terminalRecord.designation !== null &&
        typeof terminalRecord.designation !== 'string'
      ) {
        addMessage(`terminals[${index}].designation`, 'must be a string or null');
      }
      if (
        terminalRecord.polarity !== undefined &&
        terminalRecord.polarity !== null &&
        (typeof terminalRecord.polarity !== 'string' ||
          !['positive', 'negative', 'neutral', 'ground', 'bidirectional', 'n/a', 'other'].includes(
            terminalRecord.polarity,
          ))
      ) {
        addMessage(
          `terminals[${index}].polarity`,
          'must be one of positive, negative, neutral, ground, bidirectional, n/a, or other',
        );
      }
      if (
        terminalRecord.notes !== undefined &&
        terminalRecord.notes !== null &&
        typeof terminalRecord.notes !== 'string'
      ) {
        addMessage(`terminals[${index}].notes`, 'must be a string or null');
      }
    });
  }

  const connectionPoints = record.connection_points;
  const connectionPointIds = new Set<string>();
  if (connectionPoints !== undefined) {
    if (!Array.isArray(connectionPoints)) {
      addMessage('connection_points', 'must be an array when provided');
    } else {
      connectionPoints.forEach((point, index) => {
        if (point === null || typeof point !== 'object') {
          addMessage(`connection_points[${index}]`, 'must be an object');
          return;
        }
        const pointRecord = point as Record<string, unknown>;
        if (
          typeof pointRecord.id !== 'string' ||
          !/^[a-z0-9][a-z0-9._-]+$/i.test(pointRecord.id) ||
          /^\d+$/.test(pointRecord.id)
        ) {
          addMessage(
            `connection_points[${index}].id`,
            'must be a stable component-local identifier',
          );
        } else if (connectionPointIds.has(pointRecord.id)) {
          addMessage(
            `connection_points[${index}].id`,
            `duplicates connection point ID '${pointRecord.id}'`,
          );
        } else {
          connectionPointIds.add(pointRecord.id);
        }
        if (
          pointRecord.port_id !== undefined &&
          pointRecord.port_id !== null &&
          (typeof pointRecord.port_id !== 'string' ||
            !/^[a-z0-9][a-z0-9._-]+$/i.test(pointRecord.port_id))
        ) {
          addMessage(`connection_points[${index}].port_id`, 'must reference a logical port ID');
        }
        if (
          pointRecord.notes !== undefined &&
          pointRecord.notes !== null &&
          typeof pointRecord.notes !== 'string'
        ) {
          addMessage(`connection_points[${index}].notes`, 'must be a string or null');
        }
      });
    }
  }

  const conductiveRelationships = record.conductive_relationships;
  if (conductiveRelationships !== undefined) {
    if (!Array.isArray(conductiveRelationships)) {
      addMessage('conductive_relationships', 'must be an array when provided');
    } else {
      const relationshipIds = new Set<string>();
      const portIds = new Set(
        (Array.isArray(record.ports) ? record.ports : [])
          .filter((port): port is Record<string, unknown> => !!port && typeof port === 'object')
          .map((port) => port.id)
          .filter((id): id is string => typeof id === 'string'),
      );
      conductiveRelationships.forEach((relationship, index) => {
        if (relationship === null || typeof relationship !== 'object') {
          addMessage(`conductive_relationships[${index}]`, 'must be an object');
          return;
        }
        const relationshipRecord = relationship as Record<string, unknown>;
        const relationshipId = relationshipRecord.id;
        if (
          typeof relationshipId !== 'string' ||
          !/^[a-z0-9][a-z0-9._-]+$/i.test(relationshipId) ||
          /^\d+$/.test(relationshipId)
        ) {
          addMessage(
            `conductive_relationships[${index}].id`,
            'must be a stable component-local identifier',
          );
        } else if (relationshipIds.has(relationshipId)) {
          addMessage(
            `conductive_relationships[${index}].id`,
            `duplicates conductive relationship ID '${relationshipId}'`,
          );
        } else {
          relationshipIds.add(relationshipId);
        }
        const participants = relationshipRecord.participants;
        if (!Array.isArray(participants) || participants.length < 2) {
          addMessage(
            `conductive_relationships[${index}].participants`,
            'must contain at least two participants',
          );
          return;
        }
        const participantIds = new Set<string>();
        participants.forEach((participant, participantIndex) => {
          if (participant === null || typeof participant !== 'object') {
            addMessage(
              `conductive_relationships[${index}].participants[${participantIndex}]`,
              'must be an object',
            );
            return;
          }
          const participantRecord = participant as Record<string, unknown>;
          const kind = participantRecord.kind;
          const id = participantRecord.id;
          if (kind !== 'port' && kind !== 'connection_point') {
            addMessage(
              `conductive_relationships[${index}].participants[${participantIndex}].kind`,
              'must be port or connection_point',
            );
            return;
          }
          if (typeof id !== 'string') {
            addMessage(
              `conductive_relationships[${index}].participants[${participantIndex}].id`,
              'must be a stable component-local identifier',
            );
            return;
          }
          const participantKey = `${kind}:${id}`;
          if (participantIds.has(participantKey)) {
            addMessage(
              `conductive_relationships[${index}].participants`,
              `duplicates participant '${participantKey}'`,
            );
          }
          participantIds.add(participantKey);
          if (kind === 'port' && !portIds.has(id)) {
            addMessage(
              `conductive_relationships[${index}].participants[${participantIndex}].id`,
              `references unknown port '${id}'`,
            );
          }
          if (kind === 'connection_point' && !connectionPointIds.has(id)) {
            addMessage(
              `conductive_relationships[${index}].participants[${participantIndex}].id`,
              `references unknown connection point '${id}'`,
            );
          }
        });
      });
    }
  }

  const switching = record.switching;
  if (switching !== undefined && switching !== null) {
    if (typeof switching !== 'object' || Array.isArray(switching)) {
      addMessage('switching', 'must be an object or null');
    } else {
      const switchingRecord = switching as Record<string, unknown>;
      const relationshipIds = new Set(
        (Array.isArray(conductiveRelationships) ? conductiveRelationships : [])
          .filter(
            (relationship): relationship is Record<string, unknown> =>
              !!relationship && typeof relationship === 'object',
          )
          .map((relationship) => relationship.id)
          .filter((id): id is string => typeof id === 'string'),
      );
      const controlledIds = switchingRecord.controlled_relationship_ids;
      const controlledRelationshipIds = new Set<string>();
      if (!Array.isArray(controlledIds) || controlledIds.length === 0) {
        addMessage(
          'switching.controlled_relationship_ids',
          'must contain at least one conductive relationship ID',
        );
      } else {
        controlledIds.forEach((id, index) => {
          if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]+$/i.test(id)) {
            addMessage(
              `switching.controlled_relationship_ids[${index}]`,
              'must be a stable conductive relationship ID',
            );
          } else if (controlledRelationshipIds.has(id)) {
            addMessage(
              `switching.controlled_relationship_ids[${index}]`,
              `duplicates conductive relationship ID '${id}'`,
            );
          } else {
            controlledRelationshipIds.add(id);
            if (!relationshipIds.has(id)) {
              addMessage(
                `switching.controlled_relationship_ids[${index}]`,
                `references unknown conductive relationship '${id}'`,
              );
            }
          }
        });
      }
      const configurations = switchingRecord.configurations;
      if (!Array.isArray(configurations) || configurations.length === 0) {
        addMessage('switching.configurations', 'must contain at least one allowed configuration');
      } else {
        const configurationIds = new Set<string>();
        configurations.forEach((configuration, index) => {
          if (configuration === null || typeof configuration !== 'object') {
            addMessage(`switching.configurations[${index}]`, 'must be an object');
            return;
          }
          const configurationRecord = configuration as Record<string, unknown>;
          const id = configurationRecord.id;
          if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]+$/i.test(id)) {
            addMessage(
              `switching.configurations[${index}].id`,
              'must be a stable component-local identifier',
            );
          } else if (configurationIds.has(id)) {
            addMessage(
              `switching.configurations[${index}].id`,
              `duplicates switching configuration ID '${id}'`,
            );
          } else {
            configurationIds.add(id);
          }
          const activeIds = configurationRecord.active_relationship_ids;
          if (!Array.isArray(activeIds)) {
            addMessage(
              `switching.configurations[${index}].active_relationship_ids`,
              'must be an array',
            );
            return;
          }
          const activeSet = new Set<string>();
          activeIds.forEach((activeId, activeIndex) => {
            if (typeof activeId !== 'string') {
              addMessage(
                `switching.configurations[${index}].active_relationship_ids[${activeIndex}]`,
                'must be a conductive relationship ID',
              );
            } else if (activeSet.has(activeId)) {
              addMessage(
                `switching.configurations[${index}].active_relationship_ids[${activeIndex}]`,
                `duplicates conductive relationship ID '${activeId}'`,
              );
            } else {
              activeSet.add(activeId);
              if (!controlledRelationshipIds.has(activeId)) {
                addMessage(
                  `switching.configurations[${index}].active_relationship_ids[${activeIndex}]`,
                  `must reference a controlled conductive relationship '${activeId}'`,
                );
              }
            }
          });
        });
      }
    }
  }

  const protection = record.protection;
  if (protection !== undefined && protection !== null) {
    if (typeof protection !== 'object' || Array.isArray(protection)) {
      addMessage('protection', 'must be an object or null');
    } else {
      const protectionRecord = protection as Record<string, unknown>;
      const instances = protectionRecord.instances;
      const targetIds = {
        conductive_relationship: new Set(
          (Array.isArray(conductiveRelationships) ? conductiveRelationships : [])
            .filter(
              (relationship): relationship is Record<string, unknown> =>
                !!relationship && typeof relationship === 'object',
            )
            .map((relationship) => relationship.id)
            .filter((id): id is string => typeof id === 'string'),
        ),
        connection_point: connectionPointIds,
        port: new Set(
          (Array.isArray(record.ports) ? record.ports : [])
            .filter((port): port is Record<string, unknown> => !!port && typeof port === 'object')
            .map((port) => port.id)
            .filter((id): id is string => typeof id === 'string'),
        ),
      };
      if (!Array.isArray(instances) || instances.length === 0) {
        addMessage('protection.instances', 'must contain at least one protection instance');
      } else {
        const instanceIds = new Set<string>();
        instances.forEach((instance, index) => {
          if (instance === null || typeof instance !== 'object') {
            addMessage(`protection.instances[${index}]`, 'must be an object');
            return;
          }
          const instanceRecord = instance as Record<string, unknown>;
          const id = instanceRecord.id;
          if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]+$/i.test(id)) {
            addMessage(
              `protection.instances[${index}].id`,
              'must be a stable component-local identifier',
            );
          } else if (instanceIds.has(id)) {
            addMessage(`protection.instances[${index}].id`, `duplicates protection ID '${id}'`);
          } else {
            instanceIds.add(id);
          }
          const application = instanceRecord.application;
          if (application !== 'external_circuit' && application !== 'internal_device') {
            addMessage(
              `protection.instances[${index}].application`,
              'must be external_circuit or internal_device',
            );
          }
          if (instanceRecord.function !== 'overcurrent') {
            addMessage(`protection.instances[${index}].function`, 'must be overcurrent');
          }
          const target = instanceRecord.target;
          if (application === 'external_circuit' && (target === undefined || target === null)) {
            addMessage(
              `protection.instances[${index}].target`,
              'is required for external_circuit protection',
            );
          }
          if (target !== undefined && target !== null) {
            if (typeof target !== 'object' || Array.isArray(target)) {
              addMessage(`protection.instances[${index}].target`, 'must be an object');
            } else {
              const targetRecord = target as Record<string, unknown>;
              const kind = targetRecord.kind;
              const targetId = targetRecord.id;
              if (
                kind !== 'conductive_relationship' &&
                kind !== 'connection_point' &&
                kind !== 'port'
              ) {
                addMessage(
                  `protection.instances[${index}].target.kind`,
                  'must be conductive_relationship, connection_point, or port',
                );
              } else if (typeof targetId !== 'string' || !targetIds[kind].has(targetId)) {
                addMessage(
                  `protection.instances[${index}].target.id`,
                  `must reference an existing ${kind} ID`,
                );
              }
            }
          }
        });
      }
    }
  }

  const measurement = record.measurement;
  if (measurement !== undefined && measurement !== null) {
    if (typeof measurement !== 'object' || Array.isArray(measurement)) {
      addMessage('measurement', 'must be an object or null');
    } else {
      const measurementRecord = measurement as Record<string, unknown>;
      const instances = measurementRecord.instances;
      const targetIds = {
        conductive_relationship: new Set(
          (Array.isArray(conductiveRelationships) ? conductiveRelationships : [])
            .filter(
              (relationship): relationship is Record<string, unknown> =>
                !!relationship && typeof relationship === 'object',
            )
            .map((relationship) => relationship.id)
            .filter((id): id is string => typeof id === 'string'),
        ),
        connection_point: connectionPointIds,
        port: new Set(
          (Array.isArray(record.ports) ? record.ports : [])
            .filter((port): port is Record<string, unknown> => !!port && typeof port === 'object')
            .map((port) => port.id)
            .filter((id): id is string => typeof id === 'string'),
        ),
      };
      if (!Array.isArray(instances) || instances.length === 0) {
        addMessage('measurement.instances', 'must contain at least one measurement instance');
      } else {
        const instanceIds = new Set<string>();
        instances.forEach((instance, index) => {
          if (instance === null || typeof instance !== 'object') {
            addMessage(`measurement.instances[${index}]`, 'must be an object');
            return;
          }
          const instanceRecord = instance as Record<string, unknown>;
          const id = instanceRecord.id;
          if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]+$/i.test(id)) {
            addMessage(
              `measurement.instances[${index}].id`,
              'must be a stable component-local identifier',
            );
          } else if (instanceIds.has(id)) {
            addMessage(`measurement.instances[${index}].id`, `duplicates measurement ID '${id}'`);
          } else {
            instanceIds.add(id);
          }
          const quantity = instanceRecord.quantity;
          if (quantity !== 'current' && quantity !== 'voltage') {
            addMessage(`measurement.instances[${index}].quantity`, 'must be current or voltage');
          }
          const target = instanceRecord.target;
          if (!target || typeof target !== 'object' || Array.isArray(target)) {
            addMessage(`measurement.instances[${index}].target`, 'must be an object');
            return;
          }
          const targetRecord = target as Record<string, unknown>;
          const kind = targetRecord.kind;
          const targetId = targetRecord.id;
          const quantityTargetIsValid =
            (quantity === 'current' && kind === 'conductive_relationship') ||
            (quantity === 'voltage' && (kind === 'connection_point' || kind === 'port'));
          if (!quantityTargetIsValid) {
            addMessage(
              `measurement.instances[${index}].target.kind`,
              quantity === 'current'
                ? 'current measurement must target a conductive_relationship'
                : 'voltage measurement must target a connection_point or port',
            );
          } else if (
            typeof targetId !== 'string' ||
            !targetIds[kind as ComponentMeasurementTargetKind].has(targetId)
          ) {
            addMessage(
              `measurement.instances[${index}].target.id`,
              `must reference an existing ${String(kind)} ID`,
            );
          }
        });
      }
    }
  }

  if (
    record.electrical !== null &&
    record.electrical !== undefined &&
    typeof record.electrical === 'object'
  ) {
    const electricalRecord = record.electrical as Record<string, unknown>;
    for (const field of [
      'continuous_input_current_a',
      'continuous_output_current_a',
      'peak_input_current_a',
      'peak_output_current_a',
      'continuous_charge_current_a',
      'continuous_discharge_current_a',
      'peak_discharge_current_a',
      'peak_discharge_duration_s',
    ] as const) {
      validateFiniteNonNegative(`electrical.${field}`, electricalRecord[field]);
    }

    if (record.interaction_endpoints !== undefined) {
      if (!Array.isArray(record.interaction_endpoints)) {
        addMessage('interaction_endpoints', 'must be an array');
      } else {
        const endpointIds = new Set<string>();
        record.interaction_endpoints.forEach((endpoint, index) => {
          if (!endpoint || typeof endpoint !== 'object' || Array.isArray(endpoint)) {
            addMessage(`interaction_endpoints[${index}]`, 'must be an object');
            return;
          }
          if (typeof endpoint.id !== 'string' || !/^[a-z0-9][a-z0-9._-]+$/i.test(endpoint.id)) {
            addMessage(
              `interaction_endpoints[${index}].id`,
              'must be a stable component-local identifier',
            );
          } else if (endpointIds.has(endpoint.id)) {
            addMessage(
              `interaction_endpoints[${index}].id`,
              `duplicates interaction endpoint ID '${endpoint.id}'`,
            );
          } else {
            endpointIds.add(endpoint.id);
          }
          if (
            endpoint.kind !== 'communication' &&
            endpoint.kind !== 'control' &&
            endpoint.kind !== 'sensing'
          ) {
            addMessage(
              `interaction_endpoints[${index}].kind`,
              'must be communication, control, or sensing',
            );
          }
        });
      }
    }
  }

  return messages;
};

export const validateComponentLibraryRecord = (
  input: unknown,
): { ok: true; value: ComponentLibraryRecord } | { ok: false; errors: readonly string[] } => {
  const valid = validateComponentSchema(input);
  if (!valid) {
    const errors = (validateComponentSchema.errors ?? []).map(
      (err: { instancePath?: string; message?: string }) => {
        const key = err.instancePath || 'record';
        return `${key}: ${err.message ?? 'invalid value'}`;
      },
    );
    return { ok: false, errors };
  }

  const semanticErrors = [...validateEngineeringConstraints(input)];
  const record = input as ComponentLibraryRecord;
  for (const hold of record.evidence_reconciliation?.holds ?? []) {
    if (hold.scope?.any.some((branch) => branch.some((c) => !validConstraint(c))))
      semanticErrors.push('Invalid current-use condition');
    if (hold.withheld_quantity !== undefined) continue;
    if (
      !record.engineering_profile?.source_specification?.facts.some(
        (f) =>
          f.id === hold.fact_id &&
          ['rated_charge_current', 'rated_discharge_current', 'charge_power_limit'].includes(
            f.quantity,
          ),
      )
    )
      semanticErrors.push('Invalid current-use exclusion');
  }
  if (
    record.verification_status !== 'unverified' &&
    record.engineering_profile?.source_specification?.sources.some((s) => s.publication_pending)
  )
    semanticErrors.push('A publication-pending preview cannot acquire engineering authority');
  semanticErrors.push(...physicalConnectionErrors(record));
  semanticErrors.push(...installationPublicationErrors(record));
  semanticErrors.push(
    ...circuitProtectionErrors(record),
    ...conditionalEngineeringErrors(record),
    ...integralSourceProtectionErrors(record),
  );
  semanticErrors.push(...authoredProtectionTopologyErrors(record));
  const terminalIds = new Set<string>();
  const draft = record.engineering_profile?.source_specification;
  // Both recorded function generations declare physical groups. Read only
  // their common ownership fields, without downcasting a current role to v1.
  const functions = record.engineering_profile?.functional_model?.functions;
  type PortOwner = NonNullable<typeof functions>[number]['interfaces'][number];
  const interfaces = functions?.flatMap<PortOwner>((f) => f.interfaces) ?? [];
  for (const point of record.connection_points ?? []) {
    const a = point.terminal_assignment;
    if (!a) continue;
    const field = `connection_points.${point.id}.terminal_assignment`;
    const key = JSON.stringify([a.group_id, a.designation]);
    if (terminalIds.has(key))
      semanticErrors.push(field + ': duplicates a designation within its group');
    terminalIds.add(key);
    const owner = draft?.ports?.find((p) => p.id === a.group_id);
    const found =
      draft &&
      owner &&
      publishedTerminalAssignments(draft, owner).some(
        (p) =>
          p.designation === a.designation &&
          p.label === a.label &&
          p.potential === a.potential &&
          p.source_fact_id === a.source_fact_id,
      );
    if (!found)
      semanticErrors.push(field + ': requires an exact source-backed terminal assignment');
    const groups = interfaces.filter(
      (i) =>
        i.physical_terminal_group_id === a.group_id &&
        i.physical_terminal_status === 'source_grouped',
    );
    if (
      groups.length !== 1 ||
      (isPowerTerminal(a) ? point.port_id !== groups[0]?.port_id : point.port_id != null)
    )
      semanticErrors.push(
        field + ': power-port ownership does not match the group or ground assignment',
      );
  }
  if (record.engineering_profile) {
    semanticErrors.push(...engineeringProfileErrors(record.engineering_profile));
    if (
      record.engineering_profile.source_specification?.product.manufacturer !== undefined &&
      record.engineering_profile.source_specification.product.manufacturer !== record.manufacturer
    )
      semanticErrors.push(
        'engineering_profile: source draft manufacturer must match the component owner',
      );
    if (
      record.engineering_profile.component_id !== record.id ||
      record.engineering_profile.model !== record.model ||
      record.engineering_profile.manufacturer_revision !== (record.manufacturer_revision ?? null)
    )
      semanticErrors.push(
        'engineering_profile: owner/model/revision must match the canonical record',
      );
  }
  for (const path of record.power_paths ?? []) {
    const rating = path.dc_conversion;
    if (
      !rating ||
      (!rating.ambient_c && !rating.additional_conditions?.length && !rating.attribute_conditions)
    )
      continue;
    const key = `power_paths.${path.id}.dc_conversion`;
    if (
      !record.capabilities?.some(
        ({ id, type }) =>
          id === path.capability_id &&
          (type === 'dc_to_dc_conversion' || (type === 'charging' && rating.mode === 'charge')),
      ) ||
      ![path.from_port, path.to_port].every((id) =>
        record.ports?.some((port) => port.id === id && port.domain === 'dc'),
      )
    )
      semanticErrors.push(key + ': scoped duty requires a named DC conversion capability.');
    const valid = (range: ComponentLibraryRange | undefined) => !range || range.min <= range.max;
    if (!valid(rating.ambient_c)) semanticErrors.push(key + ': reversed shared ambient range.');
    for (const [attribute, { ambient_c }] of Object.entries(rating.attribute_conditions ?? {}))
      if (!valid(ambient_c))
        semanticErrors.push(
          key + '.attribute_conditions.' + attribute + ': reversed ambient range.',
        );
  }
  for (const capability of record.capabilities ?? []) {
    for (const portId of capability.port_ids ?? []) {
      if (!record.ports?.some((port) => port.id === portId))
        semanticErrors.push(
          `capabilities.${capability.id}.port_ids: missing canonical port '${portId}'.`,
        );
    }
    for (const path of record.power_paths ?? []) {
      if (
        path.capability_id === capability.id &&
        !capabilityAllowsPathParticipants(capability, path)
      )
        semanticErrors.push(
          `power_paths.${path.id}: participants contradict capabilities.${capability.id}.port_ids.`,
        );
    }
    if (record.unsupported_capabilities?.includes(capability.type))
      semanticErrors.push(
        `capabilities.${capability.id}: conflicting explicit negative capability.`,
      );
  }
  if (semanticErrors.length > 0) {
    return { ok: false, errors: semanticErrors };
  }

  return { ok: true, value: input as ComponentLibraryRecord };
};

export const normalizeComponentLibraryRecord = (input: unknown): ComponentLibraryRecord => {
  if (input === null || typeof input !== 'object') {
    throw new TypeError('A component record must be an object.');
  }
  const record = input as Record<string, unknown>;
  // Workflow verification binds exact source content, including absent fields.
  // Legacy presentation defaults would change that content and assert empty
  // collections where the human reviewed unknowns. Keep workflow records exact;
  // Node selection/loading boundaries separately validate the event and staleness.
  if (record.engineering_verification_history !== undefined)
    return { ...record } as ComponentLibraryRecord;
  const normalized = {
    ...record,
    ...(Array.isArray(record.capabilities) ? { capabilities: record.capabilities } : {}),
    ...(Array.isArray(record.ports) ? { ports: record.ports } : {}),
    ...(Array.isArray(record.connection_points)
      ? { connection_points: record.connection_points }
      : {}),
    ...(Array.isArray(record.conductive_relationships)
      ? { conductive_relationships: record.conductive_relationships }
      : {}),
    ...(record.switching !== undefined ? { switching: record.switching } : {}),
    ...(record.protection !== undefined ? { protection: record.protection } : {}),
    ...(record.measurement !== undefined ? { measurement: record.measurement } : {}),
    source_refs: Array.isArray(record.source_refs) ? record.source_refs : [],
    interfaces: normalizeTextList(record.interfaces),
    ...(Array.isArray(record.interaction_endpoints)
      ? { interaction_endpoints: record.interaction_endpoints }
      : {}),
    terminals: Array.isArray(record.terminals) ? record.terminals : [],
    required_accessories: Array.isArray(record.required_accessories)
      ? record.required_accessories
      : [],
    required_converters: Array.isArray(record.required_converters)
      ? record.required_converters
      : [],
    electrical:
      record.electrical !== null &&
      typeof record.electrical === 'object' &&
      record.electrical !== undefined
        ? {
            ...(record.electrical as Record<string, unknown>),
            input_voltage_range_v: materializeRange(
              (record.electrical as Record<string, unknown>).input_voltage_range_v,
            ),
            output_voltage_range_v: materializeRange(
              (record.electrical as Record<string, unknown>).output_voltage_range_v,
            ),
          }
        : null,
    battery:
      record.battery !== null && typeof record.battery === 'object' && record.battery !== undefined
        ? (record.battery as Record<string, unknown>)
        : null,
  } as unknown as ComponentLibraryRecord;

  return normalized;
};

export const parseComponentLibraryText = (
  sourceText: string,
  sourceLabel = 'inline-component-record',
):
  | { ok: true; value: ComponentLibraryRecord; label: string }
  | { ok: false; errors: readonly string[]; label: string } => {
  const trimmed = sourceText.trim();
  if (trimmed.length === 0) {
    return { ok: false, errors: ['Component source is empty.'], label: sourceLabel };
  }

  try {
    const parsed =
      trimmed.startsWith('{') || trimmed.startsWith('[') ? JSON.parse(trimmed) : parseYaml(trimmed);
    const validation = validateComponentLibraryRecord(parsed);
    if (!validation.ok) {
      return { ok: false, errors: validation.errors, label: sourceLabel };
    }
    return {
      ok: true,
      value: normalizeComponentLibraryRecord(validation.value),
      label: sourceLabel,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown parse error';
    return {
      ok: false,
      errors: [`Unable to parse component source (${sourceLabel}): ${message}`],
      label: sourceLabel,
    };
  }
};

const evaluateVoltageCheck = (
  component: ComponentLibraryRecord,
  context: ComponentCompatibilityEvaluationInput,
): CompatibilityCheckResult => {
  const required = context.requiredChecks?.includes('voltage') ?? false;
  const systemVoltageV = context.systemVoltageV;
  const outputVoltageV = context.outputVoltageV;

  if (!required && systemVoltageV === undefined && outputVoltageV === undefined) {
    return {
      status: 'compatible',
      required: false,
      reasons: [],
      explanation: 'No voltage requirement was supplied for this evaluation.',
    };
  }

  const electrical = component.electrical ?? null;
  const subchecks: Array<{
    label: string;
    status: CompatibilityStatus;
    reasons: string[];
    explanation: string;
  }> = [];

  const evaluateVoltageBranch = (
    label: 'system' | 'output',
    suppliedValue: number | undefined,
    rangeValue: ComponentLibraryRange | null,
    nominalValue: unknown,
    explicitLabel: string,
  ) => {
    if (suppliedValue === undefined || !Number.isFinite(suppliedValue) || suppliedValue <= 0) {
      return;
    }

    const declaredValues = normalizeVoltageSet(
      label === 'system' ? electrical?.nominal_voltage_v : electrical?.ac_output_voltage_v,
    );

    if (rangeValue !== null) {
      if (suppliedValue < rangeValue.min || suppliedValue > rangeValue.max) {
        subchecks.push({
          label,
          status: 'incompatible',
          reasons: [`voltage.${label}.range.mismatch`],
          explanation: `The ${label} voltage (${suppliedValue} V) falls outside the declared ${explicitLabel} range (${rangeValue.min} V to ${rangeValue.max} V).`,
        });
      } else {
        subchecks.push({
          label,
          status: 'compatible',
          reasons: [`voltage.${label}.range.match`],
          explanation: `The ${label} voltage (${suppliedValue} V) matches the declared ${explicitLabel} range (${rangeValue.min} V to ${rangeValue.max} V).`,
        });
      }
      return;
    }

    if (declaredValues.length === 0 && nominalValue === null) {
      subchecks.push({
        label,
        status: 'unknown',
        reasons: [`voltage.${label}.missing_range_data`],
        explanation: `No explicit ${explicitLabel} operating range or declared ${label} voltage data is available for this component.`,
      });
      return;
    }

    const matches = declaredValues.some((value) => Math.abs(value - suppliedValue) < 1e-9);
    if (!matches) {
      subchecks.push({
        label,
        status: 'incompatible',
        reasons: [`voltage.${label}.nominal_mismatch`],
        explanation: `The component does not list the ${label} voltage target (${suppliedValue} V) as a valid ${explicitLabel} value.`,
      });
      return;
    }

    subchecks.push({
      label,
      status: 'unknown',
      reasons: [`voltage.${label}.nominal_only`],
      explanation: `The ${label} voltage (${suppliedValue} V) matches the component's declared ${explicitLabel} value(s), but no verified operating range was supplied, so compatibility remains uncertain.`,
    });
  };

  evaluateVoltageBranch(
    'system',
    systemVoltageV,
    materializeRange(electrical?.input_voltage_range_v),
    electrical?.nominal_voltage_v ?? null,
    'input/system',
  );
  evaluateVoltageBranch(
    'output',
    outputVoltageV,
    materializeRange(electrical?.output_voltage_range_v),
    electrical?.ac_output_voltage_v ?? null,
    'output',
  );

  if (subchecks.length === 0) {
    return {
      status: 'unknown',
      required: required || systemVoltageV !== undefined || outputVoltageV !== undefined,
      reasons: ['voltage.missing_voltage_requirement'],
      explanation:
        'A valid system or output voltage target is required before voltage compatibility can be determined.',
    };
  }

  const statuses = subchecks.map((subcheck) => subcheck.status);
  const reasons = subchecks.flatMap((subcheck) => subcheck.reasons);
  const explanation = subchecks.map((subcheck) => subcheck.explanation).join(' ');

  let status: CompatibilityStatus = 'compatible';
  if (statuses.includes('incompatible')) {
    status = 'incompatible';
  } else if (statuses.includes('unknown')) {
    status = 'unknown';
  }

  return {
    status,
    required: required || systemVoltageV !== undefined || outputVoltageV !== undefined,
    reasons,
    explanation,
  };
};

const evaluateCurrentCheck = (
  component: ComponentLibraryRecord,
  context: ComponentCompatibilityEvaluationInput,
): CompatibilityCheckResult => {
  const requiredCurrentA = context.requiredCurrentA;
  const required =
    (context.requiredChecks?.includes('current') ?? false) || requiredCurrentA !== undefined;

  if (!required) {
    return {
      status: 'compatible',
      required: false,
      reasons: [],
      explanation: 'Current limit is not required for this evaluation.',
    };
  }

  if (requiredCurrentA === undefined) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['current.missing_required_current'],
      explanation: 'A target current was not supplied, so current compatibility remains unknown.',
    };
  }

  const limit = component.electrical?.continuous_current_a ?? null;
  if (limit === null || !Number.isFinite(limit)) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['current.missing_limit'],
      explanation:
        'The component does not declare a continuous current limit, so compatibility is unknown.',
    };
  }

  if (requiredCurrentA > limit) {
    return {
      status: 'incompatible',
      required: true,
      reasons: ['current.limit_exceeded'],
      explanation: `Required current (${requiredCurrentA} A) exceeds the component's continuous current limit (${limit} A).`,
    };
  }

  return {
    status: 'compatible',
    required: true,
    reasons: [],
    explanation: `Required current (${requiredCurrentA} A) is within the component's continuous current limit (${limit} A).`,
  };
};

const evaluatePowerCheck = (
  component: ComponentLibraryRecord,
  context: ComponentCompatibilityEvaluationInput,
): CompatibilityCheckResult => {
  const requiredPowerW = context.requiredPowerW;
  const requiredApparentPowerVa = context.requiredApparentPowerVa;
  const required =
    (context.requiredChecks?.includes('power') ?? false) ||
    requiredPowerW !== undefined ||
    requiredApparentPowerVa !== undefined;

  if (!required) {
    return {
      status: 'compatible',
      required: false,
      reasons: [],
      explanation: 'Power limit is not required for this evaluation.',
    };
  }

  const subchecks: Array<{
    status: CompatibilityStatus;
    reasons: string[];
    explanation: string;
  }> = [];

  if (requiredPowerW !== undefined) {
    const continuousPowerW = component.electrical?.continuous_power_w ?? null;
    if (continuousPowerW === null || !Number.isFinite(continuousPowerW)) {
      subchecks.push({
        status: 'unknown',
        reasons: ['power.real_power.missing_limit'],
        explanation:
          'The component does not declare a continuous real-power limit for the required power draw.',
      });
    } else if (requiredPowerW > continuousPowerW) {
      subchecks.push({
        status: 'incompatible',
        reasons: ['power.real_power.limit_exceeded'],
        explanation: `Required real power (${requiredPowerW} W) exceeds the component's continuous power limit (${continuousPowerW} W).`,
      });
    } else {
      subchecks.push({
        status: 'compatible',
        reasons: ['power.real_power.within_limit'],
        explanation: `Required real power (${requiredPowerW} W) is within the component's continuous power limit (${continuousPowerW} W).`,
      });
    }
  }

  if (requiredApparentPowerVa !== undefined) {
    const apparentLimitVa = component.electrical?.apparent_power_va ?? null;
    if (apparentLimitVa === null || !Number.isFinite(apparentLimitVa)) {
      subchecks.push({
        status: 'unknown',
        reasons: ['power.apparent_power.missing_limit'],
        explanation:
          'The component does not declare an apparent-power limit for the required apparent power draw.',
      });
    } else if (requiredApparentPowerVa > apparentLimitVa) {
      subchecks.push({
        status: 'incompatible',
        reasons: ['power.apparent_power.limit_exceeded'],
        explanation: `Required apparent power (${requiredApparentPowerVa} VA) exceeds the component's apparent power limit (${apparentLimitVa} VA).`,
      });
    } else {
      subchecks.push({
        status: 'compatible',
        reasons: ['power.apparent_power.within_limit'],
        explanation: `Required apparent power (${requiredApparentPowerVa} VA) is within the component's apparent power limit (${apparentLimitVa} VA).`,
      });
    }
  }

  if (subchecks.length === 0) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['power.missing_requirement'],
      explanation:
        'Power compatibility was requested but no real or apparent power requirement was supplied.',
    };
  }

  const reasons = subchecks.flatMap((subcheck) => subcheck.reasons);
  let status: CompatibilityStatus = 'compatible';
  if (subchecks.some((subcheck) => subcheck.status === 'incompatible')) {
    status = 'incompatible';
  } else if (subchecks.some((subcheck) => subcheck.status === 'unknown')) {
    status = 'unknown';
  }

  return {
    status,
    required: true,
    reasons,
    explanation: subchecks.map((subcheck) => subcheck.explanation).join(' '),
  };
};

const evaluateInterfaceCheck = (
  component: ComponentLibraryRecord,
  context: ComponentCompatibilityEvaluationInput,
): CompatibilityCheckResult => {
  const requiredInterfaces = toNameList(context.requiredInterfaces);
  const required =
    (context.requiredChecks?.includes('interface') ?? false) || requiredInterfaces.length > 0;

  if (!required) {
    return {
      status: 'compatible',
      required: false,
      reasons: [],
      explanation: 'No required interfaces were supplied.',
    };
  }

  if (requiredInterfaces.length === 0) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['interface.missing_required_interface'],
      explanation:
        'Interface compatibility was requested, but no required interface list was supplied.',
    };
  }

  const available = new Set(normalizeTextList(component.interfaces).map(normalizeToken));
  if (available.size === 0) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['interface.missing_component_interfaces'],
      explanation:
        'The component does not declare any interfaces, so interface compatibility is unknown.',
    };
  }

  const missing = requiredInterfaces.filter((entry) => !available.has(normalizeToken(entry)));
  if (missing.length > 0) {
    return {
      status: 'incompatible',
      required: true,
      reasons: ['interface.missing_required_interface'],
      explanation: `Required interface(s) not found on the component: ${missing.join(', ')}.`,
    };
  }

  return {
    status: 'compatible',
    required: true,
    reasons: [],
    explanation: `The component includes all required interfaces: ${requiredInterfaces.join(', ')}.`,
  };
};

const evaluateAccessoryCheck = (
  component: ComponentLibraryRecord,
  context: ComponentCompatibilityEvaluationInput,
): CompatibilityCheckResult => {
  const required =
    context.requiredChecks?.includes('accessory') ??
    (normalizeRequirementList(component.required_accessories).length > 0 &&
      context.installedAccessories !== undefined);

  if (!required) {
    return {
      status: 'compatible',
      required: false,
      reasons: [],
      explanation: 'Accessory requirements were not requested for this evaluation.',
    };
  }

  const requiredAccessories = normalizeRequirementList(component.required_accessories);
  if (requiredAccessories.length === 0) {
    return {
      status: 'compatible',
      required: false,
      reasons: [],
      explanation: 'No required accessories are declared for this component.',
    };
  }

  const installed = normalizeRequirementList(context.installedAccessories);
  if (installed.length === 0) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['accessory.missing_installed_accessories'],
      explanation:
        'The installation context does not list the accessories required by this component.',
    };
  }

  const installedSet = new Set(installed);
  const missing = requiredAccessories.filter((entry) => !installedSet.has(entry));
  if (missing.length > 0) {
    return {
      status: 'incompatible',
      required: true,
      reasons: ['accessory.missing_required_accessory'],
      explanation: `Missing required accessory(s): ${missing.join(', ')}.`,
    };
  }

  return {
    status: 'compatible',
    required: true,
    reasons: [],
    explanation: `All required accessories are present: ${requiredAccessories.join(', ')}.`,
  };
};

const evaluateConverterCheck = (
  component: ComponentLibraryRecord,
  context: ComponentCompatibilityEvaluationInput,
): CompatibilityCheckResult => {
  const required =
    context.requiredChecks?.includes('converter') ??
    (normalizeRequirementList(component.required_converters).length > 0 &&
      context.installedConverters !== undefined);

  if (!required) {
    return {
      status: 'compatible',
      required: false,
      reasons: [],
      explanation: 'Converter requirements were not requested for this evaluation.',
    };
  }

  const requiredConverters = normalizeRequirementList(component.required_converters);
  if (requiredConverters.length === 0) {
    return {
      status: 'compatible',
      required: false,
      reasons: [],
      explanation: 'No required converters are declared for this component.',
    };
  }

  const installed = normalizeRequirementList(context.installedConverters);
  if (installed.length === 0) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['converter.missing_installed_converters'],
      explanation:
        'The installation context does not list the converters required by this component.',
    };
  }

  const installedSet = new Set(installed);
  const missing = requiredConverters.filter((entry) => !installedSet.has(entry));
  if (missing.length > 0) {
    return {
      status: 'incompatible',
      required: true,
      reasons: ['converter.missing_required_converter'],
      explanation: `Missing required converter(s): ${missing.join(', ')}.`,
    };
  }

  return {
    status: 'compatible',
    required: true,
    reasons: [],
    explanation: `All required converters are present: ${requiredConverters.join(', ')}.`,
  };
};

const evaluateFitCheck = (
  component: ComponentLibraryRecord,
  context: ComponentCompatibilityEvaluationInput,
): CompatibilityCheckResult => {
  const required =
    context.requiredChecks?.includes('fit') ??
    (context.installationEnvelopeMm !== undefined && context.installationEnvelopeMm !== null);

  if (!required) {
    return {
      status: 'compatible',
      required: false,
      reasons: [],
      explanation: 'Physical fit is not required for this evaluation.',
    };
  }

  const envelope = context.installationEnvelopeMm ?? null;
  const dimensions = component.dimensions_mm ?? null;
  if (envelope === null) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['fit.missing_envelope'],
      explanation: 'No installation envelope was supplied, so fit remains unknown.',
    };
  }

  if (dimensions === null) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['fit.missing_dimensions'],
      explanation: 'The component dimensions are missing, so fit remains unknown.',
    };
  }

  const installedEnvelope = context.installedEnvelopeMm ?? null;
  if (installedEnvelope === null) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['fit.missing_installed_envelope'],
      explanation:
        'Fit cannot be evaluated from intrinsic component dimensions alone; provide a derived installed envelope for a chosen permitted orientation.',
    };
  }

  const axes = ['x', 'y', 'z'] as const;
  const axisResults = axes.map((axis) => {
    const componentValue = installedEnvelope[`world_${axis}` as 'world_x' | 'world_y' | 'world_z'];
    const envelopeValue = envelope[axis];
    if (typeof componentValue !== 'number' || !Number.isFinite(componentValue)) {
      return { axis, resolved: false as const };
    }
    if (typeof envelopeValue !== 'number' || !Number.isFinite(envelopeValue)) {
      return { axis, resolved: false as const };
    }
    return { axis, resolved: true as const, componentValue, envelopeValue };
  });

  const unresolved = axisResults.filter((entry) => !entry.resolved);
  if (unresolved.length > 0) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['fit.partial_envelope'],
      explanation: `Fit cannot be fully evaluated because some installation envelope or component dimensions are missing: ${unresolved.map((entry) => entry.axis).join(', ')}.`,
    };
  }

  const overLimit = axisResults.filter(
    (entry) =>
      entry.resolved &&
      'componentValue' in entry &&
      'envelopeValue' in entry &&
      entry.componentValue > entry.envelopeValue,
  );

  if (overLimit.length > 0) {
    return {
      status: 'incompatible',
      required: true,
      reasons: ['fit.exceeds_envelope'],
      explanation: `The component dimensions exceed the available envelope along: ${overLimit.map((entry) => entry.axis).join(', ')}.`,
    };
  }

  return {
    status: 'compatible',
    required: true,
    reasons: [],
    explanation: 'The component dimensions fit within the installation envelope.',
  };
};

const evaluateWeightCheck = (
  component: ComponentLibraryRecord,
  context: ComponentCompatibilityEvaluationInput,
): CompatibilityCheckResult => {
  const required =
    (context.requiredChecks?.includes('weight') ?? false) || context.maxWeightKg !== undefined;

  if (!required) {
    return {
      status: 'compatible',
      required: false,
      reasons: [],
      explanation: 'Weight requirements were not requested for this evaluation.',
    };
  }

  const maxWeightKg = context.maxWeightKg;
  if (maxWeightKg === undefined) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['weight.missing_constraint'],
      explanation:
        'Weight compatibility was requested, but no maximum weight constraint was supplied.',
    };
  }

  const weightKg = component.weight_kg ?? null;
  if (weightKg === null || !Number.isFinite(weightKg)) {
    return {
      status: 'unknown',
      required: true,
      reasons: ['weight.missing_weight_data'],
      explanation: 'The component does not declare a weight, so weight compatibility is unknown.',
    };
  }

  if (weightKg > maxWeightKg) {
    return {
      status: 'incompatible',
      required: true,
      reasons: ['weight.exceeds_limit'],
      explanation: `The component weight (${weightKg} kg) exceeds the allowed maximum (${maxWeightKg} kg).`,
    };
  }

  return {
    status: 'compatible',
    required: true,
    reasons: [],
    explanation: `The component weight (${weightKg} kg) is within the allowed maximum (${maxWeightKg} kg).`,
  };
};

export const evaluateAdvisoryState = (
  _component: ComponentLibraryRecord,
  advisoryInput?: (ComponentLibraryAdvisoryState & { reasons?: readonly string[] }) | null,
): AdvisoryEvaluationResult => {
  const advisoryState = advisoryInput ?? null;
  const status = advisoryState?.status ?? 'none';
  const recommendationEffect = advisoryState?.recommendation_effect ?? 'none';

  if (status === 'none') {
    return {
      status: 'none',
      recommendation_effect: 'none',
      can_recommend: true,
      reasons: ['advisory.none'],
      explanation: 'No active advisory is recorded for this component.',
    };
  }

  if (recommendationEffect === 'exclude') {
    return {
      status,
      recommendation_effect: recommendationEffect,
      can_recommend: false,
      reasons: ['advisory.exclude'],
      explanation: `The component carries an active ${status} advisory and is excluded from recommendation by policy.`,
    };
  }

  if (recommendationEffect === 'suppress_default') {
    return {
      status,
      recommendation_effect: recommendationEffect,
      can_recommend: false,
      reasons: ['advisory.suppress_default'],
      explanation: `The component carries an active ${status} advisory and default recommendation is suppressed by policy.`,
    };
  }

  if (recommendationEffect === 'warn') {
    return {
      status,
      recommendation_effect: recommendationEffect,
      can_recommend: true,
      reasons: ['advisory.warn'],
      explanation: `The component carries an active ${status} advisory; show a warning before recommending it.`,
    };
  }

  return {
    status,
    recommendation_effect: 'none',
    can_recommend: true,
    reasons: ['advisory.recorded'],
    explanation: `The component carries an active ${status} advisory, but no policy effect is configured.`,
  };
};

export const evaluateComponentCompatibility = (
  component: ComponentLibraryRecord,
  context: ComponentCompatibilityEvaluationInput = {},
): ComponentCompatibilityResult => {
  const requiredChecks = inferRequiredChecks(component, context);

  const checkNames: readonly CompatibilityCheckName[] =
    requiredChecks.length > 0 ? requiredChecks : [];

  const checks: Record<string, CompatibilityCheckResult> = {
    voltage: evaluateVoltageCheck(component, { ...context, requiredChecks: checkNames }),
    current: evaluateCurrentCheck(component, { ...context, requiredChecks: checkNames }),
    power: evaluatePowerCheck(component, { ...context, requiredChecks: checkNames }),
    interface: evaluateInterfaceCheck(component, { ...context, requiredChecks: checkNames }),
    accessory: evaluateAccessoryCheck(component, { ...context, requiredChecks: checkNames }),
    converter: evaluateConverterCheck(component, { ...context, requiredChecks: checkNames }),
    fit: evaluateFitCheck(component, { ...context, requiredChecks: checkNames }),
    weight: evaluateWeightCheck(component, { ...context, requiredChecks: checkNames }),
  };

  const requiredResults = Object.values(checks).filter((check) => check.required);
  const allReasons = requiredResults.flatMap((result) => result.reasons);
  const explanations = requiredResults
    .map((result) => result.explanation)
    .filter((entry) => entry.length > 0);

  let overallStatus: CompatibilityStatus = 'compatible';
  if (requiredResults.some((result) => result.status === 'incompatible')) {
    overallStatus = 'incompatible';
  } else if (requiredResults.some((result) => result.status === 'unknown')) {
    overallStatus = 'unknown';
  }

  return {
    status: overallStatus,
    overall: {
      status: overallStatus,
      reasons: allReasons,
      explanation:
        overallStatus === 'incompatible'
          ? 'At least one required engineering compatibility check is incompatible.'
          : overallStatus === 'unknown'
            ? 'At least one required engineering compatibility check is unknown, and no required check is incompatible.'
            : 'All required engineering compatibility checks passed.',
    },
    checks,
    reasons: allReasons,
    explanations,
    advisory: evaluateAdvisoryState(component, context.advisoryEvaluation ?? null),
  };
};

export const listComponentCompatibilityChecks = (): readonly CompatibilityCheckName[] =>
  ['voltage', 'current', 'power', 'interface', 'accessory', 'converter', 'fit', 'weight'] as const;

export const componentCompatibilityStatusFor = (
  component: ComponentLibraryRecord,
  context: ComponentCompatibilityEvaluationInput = {},
): CompatibilityStatus => evaluateComponentCompatibility(component, context).status;

export const readComponentSchema = (): Record<string, unknown> =>
  JSON.parse(JSON.stringify(componentSchema));
import type { CircuitPortEnvelope } from './circuit-sizing.js';
