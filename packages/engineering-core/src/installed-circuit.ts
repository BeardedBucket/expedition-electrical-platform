import { intervalContains } from './applicability.js';
import type { qualifyTestedDcProtectionCombination } from './tested-dc-protection-combination.js';
import { correctedConductorAmpacity } from './conductor-ampacity.js';
import { faultBand, faultEnclosureStatus } from './dc-fault-network.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { FittedParallelSharing, SimultaneousDcFault } from './parallel-conductor-bounds.js';
import { storagePhysicalBinding } from './installed-power-topology.js';
import {
  fittedDemandBinding,
  fittedDistributionBinding,
  fittedSupplyApproach,
} from './fitted-route-refinement.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { statusOf } from './nominal-domain-semantics.js';
import {
  evaluateDesignCapacityMargin,
  evaluateOperatingHeadroom,
  type DesignCapacityMargin,
} from './operating-headroom.js';
import {
  evaluateCircuitServiceEvent,
  protectorNonoperationTime,
  sizeInstalledCircuit,
  type CircuitLimit,
  type CircuitSizingIntent,
  type ServiceTransientLimit,
} from './circuit-sizing.js';
import { validateInstalledReturn } from './installed-return-path.js';
import { exclusionControlErrors, projectWitness } from './circuit-demand-evidence.js';
import type {
  evaluateStandardsSizing,
  resolveProjectDefault,
  StandardsCircuitScope,
} from './standards-policy.js';
import type { InstalledConductorTableWitness, TableConductor } from './conductor-ampacity.js';
import { protectionPublicationObservations } from './authored-protection.js';
import {
  protectionEnvironmentBasis,
  publishedProtectionEnvironment,
} from './published-rating-applicability.js';
import {
  evaluateUpstreamProtection,
  exactFeederProtectorNameplate,
  feederPublicationFacts,
  upstreamProtectionBasis,
} from './distribution-upstream-protection.js';
import {
  validTimeCurrentSections,
  type TimeCurrentBounds,
  type TimeCurrentSection,
} from './protective-device-time-current.js';

interface Range {
  readonly min: number;
  readonly max: number;
}
interface PublishedBasis {
  readonly source_ref_ids: readonly string[];
  readonly ambient_c?: Range;
  /** Unsupported additional manufacturer conditions keep this row out of evaluation. */
  readonly additional_conditions?: readonly string[];
}

export interface TerminalRating {
  /** Shared publication references for a row, with finer provenance where
   * independent assertions came from different editions or source locations. */
  readonly source_ref_ids: readonly string[];
  readonly attribute_source_ref_ids?: Readonly<
    Partial<Record<TerminalAttribute, readonly string[]>>
  >;
  /** Conditions explicitly attached to one assertion by the publication. */
  readonly attribute_conditions?: Readonly<
    Partial<Record<Exclude<TerminalAttribute, 'ambient_c' | 'domain'>, TerminalConditions>>
  >;
  readonly ambient_c?: Range;
  readonly additional_conditions?: readonly string[];
  readonly materials?: readonly string[];
  readonly area_mm2?: Range;
  readonly insulation_types?: readonly string[];
  readonly torque_nm?: Range;
  readonly rating_temperature_c?: number;
  readonly maximum_temperature_c?: number;
  readonly mating_family?: string;
  readonly working_voltage_v?: number;
  readonly domain?: 'dc' | 'ac';
  readonly continuous_a?: number;
  readonly withstand_a2s?: number;
  readonly service_transient?: ServiceTransientLimit;
}
export type TerminalAttribute =
  | 'ambient_c'
  | 'materials'
  | 'area_mm2'
  | 'insulation_types'
  | 'torque_nm'
  | 'rating_temperature_c'
  | 'maximum_temperature_c'
  | 'mating_family'
  | 'working_voltage_v'
  | 'domain'
  | 'continuous_a'
  | 'service_transient'
  | 'withstand_a2s';

interface TerminalConditions {
  readonly ambient_c?: Range;
  readonly additional_conditions?: readonly string[];
}

interface Application extends PublishedBasis {
  readonly domain: 'dc' | 'ac';
  readonly working_voltage_v: number;
  readonly continuous_a: number;
  readonly standard: string;
  readonly frequency_hz?: Range;
  readonly phases?: number;
}

export interface FaultQualification {
  readonly prospective_a: Range;
  readonly voltage_v: Range;
  readonly dc_time_constant_ms?: Range;
  readonly ac_power_factor?: Range;
  readonly ac_fault_dynamics?: 'published_rms_pf_test_conditions';
}

/** Source-owned response bounds for the exact published application. The
 * fault context is independent of the interruption and let-through evidence. */
export interface PublishedTimeCurrent extends TimeCurrentBounds {
  readonly version: 'protective-device-time-current.v1' | 'protective-device-time-current.v2';
  readonly source_ref_ids: readonly string[];
  readonly locator: string;
  readonly thermal_state: 'throughout_application' | 'cold_start_only';
  readonly conditions: FaultQualification;
}

export interface InterruptingApplication extends Application {
  readonly rating_environment_basis?: typeof protectionEnvironmentBasis;
  readonly time_current?: PublishedTimeCurrent;
  readonly use: 'primary' | 'supplemental';
  /** Published nameplate A; continuous_a is the qualified sustained envelope. */
  readonly nominal_a?: number;
  readonly trip_characteristic?: string;
  /** Rating and clearing rows may cover different real circuits. */
  readonly interruption: FaultQualification;
  readonly total_clearing?: FaultQualification & {
    readonly maximum_s: number;
    readonly maximum_a2s: number;
  };
  /** Distinct data consumers may use these separately. Neither substitutes for
   * qualified total clearing or conductor/terminal fault withstand. */
  readonly pre_arcing?: FaultQualification & {
    readonly maximum_s: number;
    readonly maximum_a2s: number;
  };
  readonly peak_let_through?: FaultQualification & { readonly maximum_peak_a: number };
  readonly overload_clearing?: FaultQualification & {
    readonly maximum_s: number;
    readonly maximum_a2s: number;
  };
  readonly ride_through?: {
    readonly tested_current_a: Range;
    readonly minimum_s: number;
    readonly minimum_repeat_interval_s?: number;
    /** Source-backed service envelope covering the same waveform and recovery
     * conditions as this exact application, including prior loading. */
    readonly service_curve?: {
      readonly version: 'protective-device-service-curve.v1';
      readonly source_ref_ids: readonly string[];
      readonly locator: string;
      readonly earliest_operation: readonly TimeCurrentSection[];
    };
  };
  readonly breaker?: {
    readonly poles_in_series: number;
    readonly direction: 'bidirectional' | 'line_to_load';
    readonly polarity?: 'positive' | 'negative';
    readonly line_port_id: string;
  };
}

/** Source-owned adjunct to the existing external protection instance and
 * conductive relationship. A holder intentionally owns no interrupt rating. */
export type CircuitProtectionSpecification =
  | {
      readonly kind: 'fuse' | 'breaker';
      readonly protection_id: string;
      readonly form_factor?: string;
      readonly applications: readonly InterruptingApplication[];
    }
  | {
      readonly kind: 'fuse_holder';
      readonly form_factor: string;
      readonly assemblies: readonly (Application & {
        readonly ambient_c: Range;
        readonly fuse_component_id: string;
        readonly assembly_sccr_a: number;
        readonly short_circuit?: FaultQualification;
        readonly mounting: string;
        readonly occupied_poles: number;
        readonly termination: TerminalRating;
      })[];
    };

export interface ConductorLeg {
  readonly size_awg?: string;
  readonly table_installation?: InstalledConductorTableWitness;
  readonly parallel_count?: number;
  readonly material: string;
  readonly area_mm2: number;
  readonly length_m: number;
  readonly insulation_type: string;
  readonly insulation_voltage_v?: number;
  readonly conductor_temperature_c?: number;
  readonly resistance?: {
    readonly reference_temperature_c: number;
    readonly resistivity_ohm_mm2_per_m: number;
    readonly temperature_coefficient_per_c: number;
    readonly assumption_id: string;
  };
  readonly ac_impedance_ohm_per_m?: number;
  readonly thermal?: {
    readonly ampacity_correction?: import('./conductor-ampacity.js').ConductorAmpacityCorrection;
    readonly assumption_id: string;
    readonly ambient_c: number;
    readonly routing: string;
    readonly bundle_size: number;
    readonly terminal_temperature_basis_c: number;
    readonly ampacity_a: number;
    readonly maximum_clearing_s: number;
    readonly withstand_a2s: number;
    readonly service_transient?: ServiceTransientLimit & {
      readonly source: { readonly url: string; readonly locator: string };
    };
  };
}

export interface Termination {
  readonly terminal_stack?: readonly string[];
  readonly endpoint_id: string;
  readonly point_id?: string;
  readonly conductor: 'positive' | 'negative' | 'ac_line' | 'ac_neutral' | 'protective_earth';
  readonly torque_nm?: number;
  readonly mating_family?: string;
  readonly mating_verified?: boolean;
}

export interface CircuitProtectionDesign {
  readonly version: 'circuit-protection-design.v1';
  readonly assumption_id: string;
  readonly conductor_ampacity_above_nominal?: true;
  readonly margins?: readonly (DesignCapacityMargin & {
    readonly target: 'conductor' | 'protective_device' | 'equipment' | 'source' | 'voltage_drop';
  })[];
}

export interface InstalledCircuitWitness {
  readonly tested_protection_combination?: import('./tested-dc-protection-combination.js').InstalledDcProtectionCombination;
  readonly protection_design?: CircuitProtectionDesign;
  readonly sizing?: CircuitSizingIntent;
  readonly supply_id: string;
  readonly protective_edge_id: string;
  readonly assumption_id: string;
  readonly working_voltage_v: Range;
  readonly continuous_load_a: number;
  readonly ambient_c?: number;
  readonly maximum_drop_v: number;
  readonly preferred_current_headroom_fraction?: number;
  readonly overload?: { readonly current_a: Range; readonly maximum_clearing_s: number };
  readonly fault?: {
    readonly prospective_a: Range;
    readonly dc_time_constant_ms?: number;
    readonly ac_power_factor?: number;
    readonly maximum_clearing_s: number;
    readonly basis_id: string;
    readonly feed_endpoints?: readonly string[];
  };
  readonly inrush?: { readonly peak_a: number; readonly duration_s: number };
  readonly startup_duty?: 'no_additional_demand';
  readonly ac?: { readonly phases: number; readonly minimum_load_pf: number };
  readonly holder?: {
    readonly instance_id: string;
    readonly mounting: string;
    readonly occupied_poles: number;
  };
  readonly breaker?: {
    readonly poles_in_series: number;
    readonly polarity?: 'positive' | 'negative';
  };
  readonly runs: readonly FittedConductorRun[];
}

export interface FittedParallelFeeder {
  readonly assumption_id: string;
  /** Each leg receives a full-load bound, including loss of another leg.
   * Positive and return counts are independent. There is no ampacity credit. */
  readonly sharing_basis: 'full_circuit_current_per_leg' | 'bounded_resistance_sharing';
  readonly shared_current?: FittedParallelSharing;
  readonly additional_legs: readonly {
    readonly id: string;
    readonly conductor: 'positive' | 'negative';
    readonly leg: ConductorLeg;
    readonly terminations: readonly Termination[];
  }[];
}

export interface FittedConductorRun {
  /** Exact stock identity for installation purchasing. Leg evidence owns the electrical ratings. */
  readonly cable_stock_id?: string;
  /** Retained when a design selects a single-conductor alternative. */
  readonly fault_exposure?: {
    readonly scope: 'concurrent_feeds';
    readonly simultaneous?: SimultaneousDcFault;
  };
  readonly parallel_feeder?: FittedParallelFeeder;
  readonly wire_edge_id: string;
  /** Legacy input retained by the wire format for review and interchange.
   * New evaluations derive Table 5 from each fitted leg's properties. */
  readonly standards_ampacity?: {
    readonly current_a: number;
    readonly assumption_id: string;
    readonly basis_id: string;
  };
  readonly outgoing: ConductorLeg;
  /** Explicit paired return for this section. It is never inferred from a
   * logical negative, chassis or AC protective-earth binding. */
  readonly return_leg?: ConductorLeg;
  /** A single-pole branch's pre-device positive lead has no extra return.
   * Its fault-return continuity is verified through the same branch's actual negative leg. */
  readonly fault_return_wire_edge_id?: string;
  readonly return_basis_id?: string;
  readonly return_endpoints?: readonly string[];
  readonly return_link_ids?: readonly string[];
  readonly terminations?: readonly Termination[];
  readonly return_terminations?: readonly Termination[];
}

const compare = (test: boolean | undefined): PassportStatus =>
  test === undefined ? 'unresolved' : test ? 'satisfied' : 'blocked';
const within = intervalContains;
const spans = (outer: Range, inner: Range) => within(inner.min, outer) && within(inner.max, outer);
function ordered(r: Range) {
  if (r.min > r.max) throw new TypeError('Reversed installed circuit range');
}
function owns(record: ComponentLibraryRecord, ids: readonly string[]) {
  return ids.length > 0 && ids.every((id) => record.source_refs?.some((ref) => ref.id === id));
}
function usable(record: ComponentLibraryRecord, row: PublishedBasis) {
  return (
    owns(record, row.source_ref_ids) &&
    !row.additional_conditions?.length &&
    !!row.ambient_c &&
    row.ambient_c.min <= row.ambient_c.max
  );
}

/** Complete context for one independently published DC interruption or
 * clearing rating. Missing DC time-constant evidence stays unknown. */
export function dcFaultQualification(
  qualification: FaultQualification | undefined,
  fault:
    { prospective_a: Range; working_voltage_v: Range; dc_time_constant_ms: number } | undefined,
): PassportStatus {
  if (!qualification || !fault) return 'unresolved';
  if (
    fault.working_voltage_v.min > fault.working_voltage_v.max ||
    fault.prospective_a.min > fault.prospective_a.max ||
    !spans(qualification.voltage_v, fault.working_voltage_v) ||
    !spans(qualification.prospective_a, fault.prospective_a)
  )
    return 'blocked';
  return compare(
    qualification.dc_time_constant_ms
      ? within(fault.dc_time_constant_ms, qualification.dc_time_constant_ms)
      : undefined,
  );
}

/** AC interruption and clearing each own their prospective-current,
 * working-voltage and fault-PF applicability. */
export function acFaultQualification(
  qualification: FaultQualification | undefined,
  fault:
    | import('./ac-design-contracts.js').AcFaultBasis
    | import('./ac-fault-contracts.js').AcProspectiveFault
    | undefined,
  automatic?: 'interruption' | 'clearing',
): PassportStatus {
  if (!qualification || !fault) return 'unresolved';
  if (automatic) {
    const derived = fault as import('./ac-fault-contracts.js').AcProspectiveFault;
    const current = faultBand(derived.prospective_a, 0)
      ? faultEnclosureStatus(
          qualification.prospective_a,
          [derived.prospective_a],
          automatic === 'clearing',
        )
      : 'unresolved';
    if (current === 'blocked' || !spans(qualification.voltage_v, derived.working_voltage_v))
      return 'blocked';
    const pf = derived.power_factor;
    const allowed = qualification.ac_power_factor;
    if (pf && allowed && (pf.min > allowed.max || pf.max < allowed.min)) return 'blocked';
    return current === 'satisfied' &&
      derived.dynamics === 'published_rms_pf_test_conditions' &&
      qualification.ac_fault_dynamics === derived.dynamics &&
      pf &&
      allowed &&
      spans(allowed, pf)
      ? 'satisfied'
      : 'unresolved';
  }
  if (
    fault.working_voltage_v.min > fault.working_voltage_v.max ||
    fault.prospective_a.min > fault.prospective_a.max ||
    !spans(qualification.voltage_v, fault.working_voltage_v) ||
    !spans(qualification.prospective_a, fault.prospective_a)
  )
    return 'blocked';
  return compare(
    qualification.ac_power_factor && typeof fault.power_factor === 'number'
      ? within(fault.power_factor, qualification.ac_power_factor)
      : undefined,
  );
}

/** AJV owns the wire shape. Canonical validation also rejects inverted source
 * intervals and evidence references owned by a different record. */
export function circuitProtectionErrors(record: ComponentLibraryRecord): string[] {
  const errors = exclusionControlErrors(record);
  const range = (value: Range | undefined, path: string) => {
    if (value && value.min > value.max) errors.push(path + ': inverted qualification range');
  };
  const basis = (value: PublishedBasis, path: string) => {
    if (!owns(record, value.source_ref_ids))
      errors.push(path + ': canonical source references are required');
    range(value.ambient_c, path + '.ambient_c');
  };
  const terminal = (value: TerminalRating, path: string) => {
    if (!owns(record, value.source_ref_ids))
      errors.push(path + ': canonical source references are required');
    for (const [attribute, ids] of Object.entries(value.attribute_source_ref_ids ?? {}))
      if (!(attribute in value) || !owns(record, ids))
        errors.push(path + '.' + attribute + ': assertion or exact source reference missing');
    for (const [attribute, conditions] of Object.entries(value.attribute_conditions ?? {})) {
      if (!Object.hasOwn(value, attribute))
        errors.push(path + '.' + attribute + ': scoped condition requires its exact assertion');
      range(conditions.ambient_c, path + '.attribute_conditions.' + attribute + '.ambient_c');
    }
    range(value.ambient_c, path + '.ambient_c');
    range(value.area_mm2, path + '.area_mm2');
    range(value.torque_nm, path + '.torque_nm');
    if (
      value.rating_temperature_c !== undefined &&
      value.maximum_temperature_c !== undefined &&
      value.rating_temperature_c > value.maximum_temperature_c
    )
      errors.push(path + ': termination rating basis exceeds maximum temperature');
  };
  for (const point of record.connection_points ?? []) {
    if (point.termination_rating)
      terminal(point.termination_rating, 'connection_points.' + point.id + '.termination_rating');
    const mating = point.dc_mating;
    for (const [attribute, condition] of Object.entries(mating?.attribute_conditions ?? {})) {
      const path = `connection_points.${point.id}.dc_mating.attribute_conditions.${attribute}`;
      if (!Object.hasOwn(mating!, attribute))
        errors.push(path + ': scoped condition requires its exact assertion');
      range(condition.ambient_c, path + '.ambient_c');
    }
  }
  for (const [contact, rating] of Object.entries(
    record.ac_equipment?.contact_operating_ranges ?? {},
  )) {
    for (const [attribute, condition] of Object.entries(rating.attribute_conditions ?? {})) {
      const path = `ac_equipment.contact_operating_ranges.${contact}.attribute_conditions.${attribute}`;
      if (!Object.hasOwn(rating, attribute))
        errors.push(path + ': scoped condition requires its exact assertion');
      range(condition.ambient_c, path + '.ambient_c');
    }
  }
  const ac = record.ac_equipment;
  range(
    ac?.residual?.application?.continuous_conditions?.ambient_c,
    'ac_equipment.residual.application.continuous_conditions.ambient_c',
  );
  range(
    ac?.split_phase?.line_2_residual?.application?.continuous_conditions?.ambient_c,
    'ac_equipment.split_phase.line_2_residual.application.continuous_conditions.ambient_c',
  );
  range(
    ac?.split_phase?.residual?.continuous_conditions?.ambient_c,
    'ac_equipment.split_phase.residual.continuous_conditions.ambient_c',
  );
  for (const port of record.ports ?? []) {
    const rows = port.circuit_operating_envelopes ?? [];
    if (new Set(rows.map((r) => r.id)).size !== rows.length)
      errors.push('ports.' + port.id + ': duplicate circuit operating envelope');
    for (const row of rows) {
      const path = 'ports.' + port.id + '.circuit_operating_envelopes.' + row.id;
      if (!owns(record, row.source_ref_ids))
        errors.push(path + ': canonical source references are required');
      range(row.voltage_v, path + '.voltage_v');
      if (row.enforced_setting && row.enforced_setting.min_a > row.enforced_setting.max_a)
        errors.push(path + ': invalid enforceable setting range');
      if (
        row.power_path_id &&
        !record.power_paths?.some(
          (p) =>
            p.id === row.power_path_id &&
            (row.use === 'source' ? p.to_port : p.from_port) === port.id,
        )
      )
        errors.push(path + ': directed power path does not own this exact port');
      if (row.conversion && (row.use !== 'load' || !row.power_path_id))
        errors.push(path + ': input conversion bound requires an exact directed power path');
      if (row.maximum_acceptance_a !== undefined && (row.use !== 'load' || port.domain !== 'dc'))
        errors.push(path + ': acceptance bound requires a receiving DC port');
      if (
        row.continuous_a === undefined &&
        row.continuous_w === undefined &&
        row.maximum_acceptance_a === undefined &&
        !row.conversion
      )
        errors.push(path + ': explicit continuous capability, demand or acceptance is required');
      if ((row.timed_a === undefined) !== (row.timed_duration_s === undefined))
        errors.push(path + ': timed current and duration must be qualified together');
      if (
        (row.timed_kind !== undefined && row.timed_a === undefined) ||
        (row.timed_minimum_interval_s !== undefined &&
          (row.timed_kind === undefined ||
            row.timed_kind === 'single_event' ||
            row.timed_minimum_interval_s <= (row.timed_duration_s ?? 0)))
      )
        errors.push(
          path + ': a recurring service interval must exceed the qualified timed duration',
        );
    }
  }
  const spec = record.circuit_protection;
  if (!spec) return errors;
  const fault = (value: FaultQualification | undefined, path: string) => {
    if (!value) return;
    range(value.prospective_a, path + '.prospective_a');
    range(value.voltage_v, path + '.voltage_v');
    range(value.dc_time_constant_ms, path + '.dc_time_constant_ms');
    range(value.ac_power_factor, path + '.ac_power_factor');
  };
  if (spec.kind === 'fuse_holder')
    spec.assemblies.forEach((row, i) => {
      const p = 'circuit_protection.assemblies.' + i;
      basis(row, p);
      range(row.frequency_hz, p + '.frequency_hz');
      terminal(row.termination, p + '.termination');
      fault(row.short_circuit, p + '.short_circuit');
    });
  else {
    if (
      record.product_role !== spec.kind ||
      !record.protection?.instances.some(
        (p) =>
          p.id === spec.protection_id &&
          p.application === 'external_circuit' &&
          p.function === 'overcurrent' &&
          p.target?.kind === 'conductive_relationship' &&
          record.conductive_relationships?.some((r) => r.id === p.target?.id),
      )
    )
      errors.push(
        'circuit_protection: exact product role and existing external conductive protection target required',
      );
    spec.applications.forEach((row, i) => {
      const p = 'circuit_protection.applications.' + i;
      basis(row, p);
      if (!row.ambient_c && row.rating_environment_basis !== protectionEnvironmentBasis)
        errors.push(p + ': ambient range or explicit publication basis required');
      if (row.nominal_a !== undefined && row.continuous_a > row.nominal_a)
        errors.push(
          p + ': qualified continuous current cannot exceed the nominal overcurrent rating',
        );
      range(row.frequency_hz, p + '.frequency_hz');
      range(row.ride_through?.tested_current_a, p + '.ride_through');
      const service = row.ride_through?.service_curve;
      if (
        service &&
        (!owns(record, service.source_ref_ids) ||
          !service.locator.trim() ||
          !validTimeCurrentSections(service.earliest_operation))
      )
        errors.push(
          p + '.ride_through.service_curve: service curve authority or coordinates invalid',
        );
      fault(row.interruption, p + '.interruption');
      fault(row.total_clearing, p + '.total_clearing');
      fault(row.overload_clearing, p + '.overload_clearing');
      fault(row.pre_arcing, p + '.pre_arcing');
      fault(row.peak_let_through, p + '.peak_let_through');
      const curves = row.time_current;
      if (curves) {
        const path = p + '.time_current';
        if (!owns(record, curves.source_ref_ids) || !curves.locator.trim())
          errors.push(path + ': exact curve source and locator are required');
        fault(curves.conditions, path + '.conditions');
        for (const [name, sections] of [
          ['earliest_operation', curves.earliest_operation],
          ['latest_total_clearing', curves.latest_total_clearing],
        ] as const)
          if (sections && !validTimeCurrentSections(sections))
            errors.push(path + '.' + name + ': invalid ordered time-current sections');
      }
      if (
        row.breaker &&
        !record.ports?.some(
          (port) => port.id === row.breaker!.line_port_id && port.domain === row.domain,
        )
      )
        errors.push(p + ': breaker line port must match the qualified domain');
    });
  }
  return errors;
}

function usableTerminal(record: ComponentLibraryRecord, row: TerminalRating) {
  return (
    owns(record, row.source_ref_ids) &&
    !row.additional_conditions?.length &&
    Object.values(row.attribute_source_ref_ids ?? {}).every((ids) => owns(record, ids))
  );
}

/** Independent fields support independent predicates. Missing installation
 * instructions remain visible without erasing the manufacturer's port. */
export function circuitTerminationChecks(
  leg: ConductorLeg,
  termination: Termination,
  rating: TerminalRating | undefined,
  voltage: number,
  domain: 'dc' | 'ac',
  currentAmbient: number | undefined,
  totalClearingA2s?: number,
  continuousA?: number,
  applicabilityResolved = false,
) {
  return {
    conductor_function: compare(
      domain === 'dc'
        ? ['positive', 'negative'].includes(termination.conductor)
        : ['ac_line', 'ac_neutral'].includes(termination.conductor),
    ),
    domain: compare(rating?.domain === undefined ? undefined : rating.domain === domain),
    working_voltage: compare(
      rating?.working_voltage_v === undefined ? undefined : voltage <= rating.working_voltage_v,
    ),
    material: compare(rating?.materials?.includes(leg.material)),
    size: compare(rating?.area_mm2 ? within(leg.area_mm2, rating.area_mm2) : undefined),
    insulation: compare(rating?.insulation_types?.includes(leg.insulation_type)),
    torque: compare(
      rating?.torque_nm && termination.torque_nm !== undefined
        ? within(termination.torque_nm, rating.torque_nm)
        : undefined,
    ),
    family: compare(
      rating?.mating_family !== undefined && termination.mating_family !== undefined
        ? rating.mating_family === termination.mating_family
        : undefined,
    ),
    installed_mating: compare(termination.mating_verified),
    terminal_basis: compare(
      rating?.rating_temperature_c !== undefined && leg.thermal
        ? leg.thermal.terminal_temperature_basis_c <= rating.rating_temperature_c
        : undefined,
    ),
    temperature: compare(
      rating?.maximum_temperature_c !== undefined && leg.conductor_temperature_c !== undefined
        ? leg.conductor_temperature_c <= rating.maximum_temperature_c
        : undefined,
    ),
    // Current callers already intersect the published conditions with the
    // fitted point. A missing ambient clause cannot become a second gate.
    ...(!applicabilityResolved
      ? {
          ambient: compare(
            rating?.ambient_c && currentAmbient !== undefined
              ? within(currentAmbient, rating.ambient_c)
              : undefined,
          ),
        }
      : {}),
    continuous: compare(
      rating?.continuous_a !== undefined && continuousA !== undefined
        ? continuousA <= rating.continuous_a
        : undefined,
    ),
    fault_withstand: compare(
      rating?.withstand_a2s !== undefined && totalClearingA2s !== undefined
        ? totalClearingA2s <= rating.withstand_a2s
        : undefined,
    ),
  };
}

/** Resistance of one physical DC conductor at its installed temperature.
 * The caller owns qualification of the project resistance premise. */
export function circuitLegResistance(
  leg: ConductorLeg,
  hasProjectBasis: (id: string) => boolean,
): number | undefined {
  const r = leg.resistance;
  if (!r || leg.conductor_temperature_c === undefined || !hasProjectBasis(r.assumption_id)) return;
  const factor =
    1 + r.temperature_coefficient_per_c * (leg.conductor_temperature_c - r.reference_temperature_c);
  if (factor > 0) return (r.resistivity_ohm_mm2_per_m * factor * leg.length_m) / leg.area_mm2;
}

/** Series section of the ordinary Phase 3 graph. No rating on a different
 * instance or supply can prove a fitted edge here. */
export function evaluateInstalledCircuits(
  context: InstalledSystemContext,
  applyStandards: typeof evaluateStandardsSizing,
  resolveDefault: typeof resolveProjectDefault,
  registryVersion: string,
  qualifyTestedCombination: (
    circuit: InstalledCircuitWitness,
    application: InterruptingApplication | undefined,
    evidence: string[],
  ) => ReturnType<typeof qualifyTestedDcProtectionCombination>,
  qualifiedCarryByEdge: ReadonlyMap<string, number> = new Map(),
  derivedCircuits?: ReadonlyMap<string, InstalledCircuitWitness>,
  physicalFaultCases?: ReadonlyMap<string, readonly Range[]>,
) {
  const { topology, request, edges, bindings, componentFor, consume, decide, derive } = context;
  const results = new Map<
    string,
    {
      status: PassportStatus;
      zone: PassportStatus;
      sizing: PassportStatus;
      circuit: InstalledCircuitWitness;
      deferred_exposures?: readonly string[];
      tested_combination?: ReturnType<typeof qualifyTestedDcProtectionCombination>;
      protection_application?: {
        application: InterruptingApplication;
        component_id: string;
      };
    }
  >();
  const counts = new Map<string, number>();
  for (const c of topology.installed_circuits ?? [])
    for (const r of c.runs)
      for (const id of r.return_link_ids ?? []) counts.set(id, (counts.get(id) ?? 0) + 1);
  const sharedReturn = new Set(
    [...counts.entries()].filter(([, count]) => count > 1).map(([id]) => id),
  );
  const assumption = (id: string | undefined) =>
    id !== undefined && request.assumptions.some((a) => a.id === id && !!a.statement.trim());
  for (const installed of topology.installed_circuits ?? []) {
    const circuit = derivedCircuits?.get(installed.protective_edge_id) ?? installed;
    const protective = edges.get(circuit.protective_edge_id);
    const supply = request.requirements.supplies.find((s) => s.id === circuit.supply_id);
    if (
      protective?.kind !== 'conductive' ||
      !supply?.edge_ids.includes(protective.id) ||
      results.has(protective.id) ||
      !assumption(circuit.assumption_id)
    )
      throw new TypeError(
        'Installed circuit requires one exact protection edge, route and design assumption',
      );
    ordered(circuit.working_voltage_v);
    if (circuit.fault) ordered(circuit.fault.prospective_a);
    if (circuit.overload) ordered(circuit.overload.current_a);
    const from = context.endpointDomain(protective.from);
    const to = context.endpointDomain(protective.to);
    const domain = from.kind === 'ac' ? 'ac' : 'dc';
    const owned = componentFor(protective.instance_id);
    const ids: string[] = [];
    const role = consume(owned, 'product_role', owned.product_role, ids);
    const spec = consume(owned, 'circuit_protection', owned.circuit_protection, ids);
    const authored = consume(
      owned,
      'engineering_profile.source_specification.product.role_proposal.protection',
      owned.engineering_profile?.source_specification?.product.role_proposal?.protection,
      ids,
    );
    // The reviewed role proves product function, never a fitted application's
    // continuous, fault, clearing or directional envelope. Those still come
    // exclusively from the qualified circuit rows below.
    const external = consume(owned, 'protection', owned.protection, ids)?.instances.find(
      (p) =>
        (authored || p.id === (spec?.kind === 'fuse_holder' ? undefined : spec?.protection_id)) &&
        p.function === 'overcurrent' &&
        p.application === 'external_circuit' &&
        p.target?.kind === 'conductive_relationship' &&
        p.target.id === protective.relationship_id,
    );
    const states: PassportStatus[] = [];
    const limits: CircuitLimit[] = [];
    const conductorRatings: (number | null)[] = [];
    const outgoingConductors: TableConductor[] = [];
    const returnConductors: TableConductor[] = [];
    const passivePolicyLimits: (number | null)[] = [];
    const terminalPolicyLimits: (number | null)[] = [];
    let protectionZoneInventoryKnown = false;
    let fittedDropV: number | undefined;
    const pathEdges = supply.edge_ids.map((id) => edges.get(id));
    if (pathEdges.some((e) => !e))
      throw new TypeError('Installed protection route references a missing edge');
    const before = pathEdges.slice(0, supply.edge_ids.indexOf(protective.id)).reverse();
    const lastConversion = before.findIndex((e) => e?.kind === 'power_path');
    const sourceSide =
      lastConversion === -1
        ? [
            ...before,
            ...fittedSupplyApproach(
              context,
              supply.from,
              circuit.sizing?.cases.flatMap((point) =>
                point.sources.map((binding) => binding.binding_id),
              ),
            ).reverse(),
          ]
        : before.slice(0, lastConversion);
    const after = pathEdges.slice(supply.edge_ids.indexOf(protective.id) + 1);
    const nextBoundary = after.findIndex(
      (e) =>
        e?.kind === 'power_path' ||
        (e?.kind === 'conductive' &&
          topology.installed_circuits?.some((c) => c.protective_edge_id === e.id)),
    );
    const feederDestination = circuit.sizing?.feeder?.distribution_endpoint_id;
    const feederEnd =
      feederDestination === undefined ? -1 : after.findIndex((e) => e?.to === feederDestination);
    // The branch line-side wire follows the feeder's boundary on the same
    // supply route. Its conductor remains an independent site in fault proof.
    const end = nextBoundary < 0 ? after.length : nextBoundary;
    const downstream = after.slice(0, feederEnd < 0 ? end : Math.min(end, feederEnd + 1));
    const upstreamExposures = sourceSide.map((e) => e!.id);
    const protectiveInstanceId = protective.instance_id;
    const declaredSourceInstances = new Set(
      circuit.sizing?.cases.flatMap((c) =>
        c.sources.map((s) => bindings.get(s.binding_id)?.instance_id),
      ) ?? [],
    );
    const pathLimit = (e: NonNullable<(typeof pathEdges)[number]>): CircuitLimit => {
      if (e.kind === 'conductive') {
        const item = componentFor(e.instance_id);
        const relation = consume(
          item,
          `conductive_relationships.${e.relationship_id}`,
          item.conductive_relationships?.find((r) => r.id === e.relationship_id),
          ids,
        );
        const current = relation?.constraints?.filter(
          (r) =>
            r.domain === domain &&
            r.quantity === 'current' &&
            r.unit === 'A' &&
            r.kind === 'continuous_rating' &&
            !r.conditions?.length &&
            r.value !== undefined,
        );
        return {
          owner: e.id,
          current_a:
            item.conditional_engineering?.kind === 'contact_carry' &&
            item.conditional_engineering.relationship_id === e.relationship_id
              ? (qualifiedCarryByEdge.get(e.id) ?? null)
              : current?.length === 1
                ? current[0]!.value!
                : null,
          evidence_id: `${item.id}:conductive_relationships.${e.relationship_id}`,
        };
      }
      return {
        owner: e.id,
        current_a: null,
        evidence_id: 'separate_source_side_fitted_design_needed',
      };
    };
    const exposedLimits = sourceSide.map((e) => pathLimit(e!));
    for (const e of downstream)
      if (e?.kind === 'conductive') {
        const limit = pathLimit(e);
        limits.push(limit);
        passivePolicyLimits.push(limit.current_a);
      }
    const check = (
      key: string,
      status: PassportStatus,
      message: string,
      inputs: unknown = null,
      extraEvidence: string[] = [],
    ) => {
      states.push(
        decide(
          `circuit:${protective.id}:${key}`,
          status,
          'installed_circuit',
          message,
          inputs,
          extraEvidence.length ? [...ids, ...extraEvidence] : ids,
          [circuit.assumption_id],
        ),
      );
    };
    check(
      'device',
      authored?.use === 'supplemental' ||
        spec?.kind === 'fuse_holder' ||
        (role && role !== 'fuse' && role !== 'breaker')
        ? 'blocked'
        : ((spec && spec.kind === role) || authored?.use === 'primary') && external
          ? 'satisfied'
          : 'unresolved',
      'The exact fitted fuse or breaker must own external overcurrent interruption on the selected relationship.',
    );
    const currentEnvironments = context.currentTerminalRatings;
    const profiles =
      spec && spec.kind !== 'fuse_holder'
        ? spec.applications.filter((a) =>
            currentEnvironments || a.rating_environment_basis
              ? owns(owned, a.source_ref_ids)
              : usable(owned, a),
          )
        : [];
    const rows = profiles.filter((a) => a.domain === domain);
    const ambient = circuit.ambient_c;
    const establishedAmbient = projectWitness(context, circuit.assumption_id) ? ambient : undefined;
    const environments = rows.map((row) =>
      currentEnvironments || row.rating_environment_basis
        ? publishedProtectionEnvironment(row, establishedAmbient)
        : null,
    );
    const currentApplication = currentEnvironments || environments.some(Boolean);
    const applicable = rows.filter((row, index) => {
      const environment = environments[index];
      return environment
        ? environment.status === 'applicable'
        : ambient !== undefined && !!row.ambient_c && within(ambient, row.ambient_c);
    });
    const a = applicable.length === 1 ? applicable[0] : undefined;
    if (topology.upstream_protection_basis === upstreamProtectionBasis && feederDestination) {
      const endpoint = bindings.get(feederDestination);
      const panel = endpoint && componentFor(endpoint.instance_id);
      const feederFacts = feederPublicationFacts(panel);
      if (endpoint && panel && feederFacts.length) {
        const sourcePath = 'engineering_profile.source_specification.facts.';
        const assertions = feederFacts.flatMap((fact) => {
          const admitted = consume(panel, sourcePath + fact.id, fact, ids);
          return admitted ? [admitted] : [];
        });
        const model = consume(
          panel,
          'engineering_profile.functional_model',
          panel.engineering_profile?.functional_model,
          ids,
        );
        // The exact circuit must reach the named input before another OCPD or
        // conversion boundary. A protection witness elsewhere on the system
        // cannot satisfy this product's incoming-device restriction.
        const reachesPanel =
          downstream.at(-1)?.to === endpoint.id &&
          downstream.every(
            (edge, index) =>
              edge?.from === (index === 0 ? protective.to : downstream[index - 1]?.to),
          ) &&
          model?.functions.some(
            (fn) =>
              fn.kind === 'distribution' &&
              fn.interfaces.some(
                ({ port_id, role }) => role === 'input' && port_id === endpoint.port_id,
              ),
          );
        const sourceApplications =
          spec && spec.kind !== 'fuse_holder'
            ? spec.applications.filter(
                (row) => row.domain === domain && owns(owned, row.source_ref_ids),
              )
            : [];
        const nameplate =
          reachesPanel &&
          external &&
          (role === 'fuse' || role === 'breaker') &&
          (spec?.kind === role || authored?.use === 'primary')
            ? exactFeederProtectorNameplate(owned, sourceApplications, domain)
            : undefined;
        for (const fact of nameplate?.facts ?? []) consume(owned, sourcePath + fact.id, fact, ids);
        const qualifiedNameplate = nameplate?.facts.every((fact) =>
          context.canUse(owned, sourcePath + fact.id),
        )
          ? nameplate.nominal
          : undefined;
        const evaluated = evaluateUpstreamProtection(
          assertions,
          circuit,
          domain,
          qualifiedNameplate,
        );
        if (feederFacts.some(({ quantity }) => quantity === 'upstream_protection_max'))
          check(
            'upstream-protector-ceiling',
            compare(evaluated.result),
            'Compare the exact upstream protector nameplate with the published mandatory ceiling for the fitted distribution input.',
            {
              distribution_binding_id: endpoint.id,
              protector_instance_id: protective.instance_id,
              association: reachesPanel ? 'established' : 'unresolved',
              protector_nameplate_a: qualifiedNameplate ?? null,
              maximum_upstream_protection_a: evaluated.maximum ?? null,
              source_applicability: evaluated.rows,
            },
          );
        if (reachesPanel)
          for (const { value_a } of evaluated.recommendations)
            context.warnings.push({
              code: 'published_upstream_protector_recommendation',
              instance_id: endpoint.instance_id,
              message: `The distribution input has a published ${value_a} A upstream protection recommendation. The applicable mandatory ceiling is evaluated separately.`,
            });
      }
    }
    // Legacy applications carried one combined rating. Protection-first policy
    // additionally requires a separately identified nameplate rating.
    const ratedOcpd = a?.nominal_a ?? a?.continuous_a;
    // The exact reviewed pole and domain marking answer only which
    // electrical domain is documented. Do not turn a nominal marking
    // into a continuous envelope, working voltage or interruption proof.
    const domainFacts: string[] = [];
    const markings =
      topology.published_domain_basis === 'logical-domain-evidence.v1' &&
      !spec &&
      authored?.use === 'primary' &&
      external &&
      (role === 'fuse' || role === 'breaker') &&
      authored.domains.includes(domain)
        ? protectionPublicationObservations(owned, 'protection.voltage_rating', domain, []).filter(
            (f) =>
              f.basis === 'nominal' &&
              f.normalized.unit === 'V' &&
              typeof f.normalized.value === 'number' &&
              f.normalized.value > 0 &&
              !f.conditions.length &&
              !f.unresolved_conditions.length &&
              consume(
                owned,
                'engineering_profile.source_specification.facts.' + f.id,
                f,
                domainFacts,
              ),
          )
        : [];
    const domainOnly = markings.length === 1;
    const sourceDeclaresDomain =
      spec && spec.kind !== 'fuse_holder' && spec.applications.some((row) => row.domain === domain);
    check(
      'domain',
      compare(
        from.kind === to.kind && !(authored && !authored.domains.includes(domain))
          ? rows.length || domainOnly
            ? true
            : profiles.length && !sourceDeclaresDomain
              ? false
              : undefined
          : false,
      ),
      domainOnly
        ? 'The exact external pole has a published rating in this electrical domain. Installed voltage, current, fault and directional limits remain independent.'
        : 'An applicable rating in the installed electrical domain is required.',
      {
        domain,
        published_domains: domainOnly ? [domain] : profiles.map((p) => p.domain),
        ...(domainOnly ? { nominal_fact_id: markings[0]!.id } : {}),
      },
      domainOnly ? domainFacts : [],
    );
    const volts = circuit.working_voltage_v;
    const upstreamConverters = supply.edge_ids
      .slice(0, supply.edge_ids.indexOf(protective.id))
      .some((id) => edges.get(id)?.kind === 'power_path');
    const externalVoltage = upstreamConverters
      ? undefined
      : request.requirements.operating_point?.external_supplies.find(
          (source) => source.domain_id === supply.from,
        )?.voltage_v;
    check(
      'voltage',
      compare(
        [from.nominal_voltage_v, to.nominal_voltage_v, externalVoltage].some(
          (v) => v !== undefined && !within(v, volts),
        )
          ? false
          : a
            ? volts.max <= a.working_voltage_v
            : undefined,
      ),
      'Installed voltage interval must cover nominal and fit the source working voltage.',
      volts,
    );
    const continuous = a && circuit.continuous_load_a <= a.continuous_a;
    const preference = circuit.preferred_current_headroom_fraction;
    check(
      'continuous',
      compare(continuous),
      'Continuous circuit load must be within the protector continuous rating in this domain.',
      {
        current_a: circuit.continuous_load_a,
        limit_a: a?.continuous_a ?? null,
        ...(preference === undefined
          ? {}
          : {
              headroom: evaluateOperatingHeadroom(
                { check_id: 'continuous', minimum_fraction: preference },
                {
                  truth: continuous === undefined ? 'UNKNOWN' : continuous ? 'YES' : 'NO',
                  actual: circuit.continuous_load_a,
                  limit: a?.continuous_a,
                  fact_ids: a ? [...a.source_ref_ids] : [],
                },
              ),
            }),
      },
    );
    check(
      'application',
      compare(
        currentApplication
          ? a
            ? true
            : undefined
          : ambient === undefined || !rows.length || applicable.length > 1
            ? undefined
            : !!a,
      ),
      'Manufacturer ambient and additional conditions must be established for this exact rating.',
      currentApplication ? { environments } : null,
    );
    if (domain === 'ac')
      check(
        'ac-application',
        compare(
          a?.frequency_hz &&
            a.phases !== undefined &&
            circuit.ac &&
            from.frequency_hz !== undefined &&
            to.frequency_hz !== undefined
            ? within(from.frequency_hz, a.frequency_hz) &&
                within(to.frequency_hz, a.frequency_hz) &&
                circuit.ac.phases === a.phases
            : undefined,
        ),
        'AC frequency and phase count must match the published application.',
      );
    if (spec?.kind === 'breaker' || (authored && role === 'breaker')) {
      const b = a?.breaker,
        fitted = circuit.breaker;
      const line = bindings.get(protective.from);
      const poleCount = authored
        ? protectionPublicationObservations(owned, 'protection.protected_poles', domain, [])
            .map((f) =>
              consume(owned, 'engineering_profile.source_specification.facts.' + f.id, f, ids),
            )
            .filter((f) => f !== undefined)
        : [];
      const publishedCount = poleCount.length === 1 ? poleCount[0]!.normalized.value : undefined;
      check(
        'breaker',
        compare(
          fitted && typeof publishedCount === 'number' && fitted.poles_in_series > publishedCount
            ? false
            : b && fitted && line
              ? b.poles_in_series === fitted.poles_in_series &&
                (b.direction === 'bidirectional' || b.line_port_id === line.port_id) &&
                (!b.polarity || fitted.polarity === b.polarity)
              : undefined,
        ),
        'Breaker series poles, DC polarity and required line-to-load direction must match.',
      );
      if (domain === 'dc' && b?.polarity && line) {
        const layout = consume(
          owned,
          'physical_connection_model',
          owned.physical_connection_model,
          ids,
        );
        const linePoints = new Set(
          layout?.groups.filter((g) => g.port_id === line.port_id).flatMap((g) => g.terminal_ids),
        );
        const observed = layout?.terminals.filter(
          (t) => linePoints.has(t.point_id) && ['positive', 'negative'].includes(t.conductor),
        );
        const mapping = line.connection_verification;
        const applicable =
          observed?.length === 1
            ? observed
            : mapping?.mapping_status === 'confirmed' &&
                projectWitness(context, mapping.assumption_id)
              ? observed?.filter((point) =>
                  mapping.assignments.some(
                    (a) => a.point_id === point.point_id && a.conductor === point.conductor,
                  ),
                )
              : undefined;
        check(
          'breaker-line-polarity',
          compare(applicable?.length === 1 ? applicable[0]!.conductor === b.polarity : undefined),
          'A polarized breaker requires the actual line binding to have the documented potential.',
        );
      }
    }
    const fault = circuit.fault;
    const contextCovered = (qualification: FaultQualification | undefined) => {
      if (
        !fault ||
        !qualification ||
        !assumption(fault.basis_id) ||
        !spans(qualification.voltage_v, volts)
      )
        return undefined;
      return domain === 'dc'
        ? (fault.dc_time_constant_ms !== undefined &&
            qualification.dc_time_constant_ms &&
            within(fault.dc_time_constant_ms, qualification.dc_time_constant_ms)) ||
            undefined
        : (fault.ac_power_factor !== undefined &&
            qualification.ac_power_factor &&
            within(fault.ac_power_factor, qualification.ac_power_factor)) ||
            undefined;
    };
    const automaticFault =
      derivedCircuits?.has(protective.id) && fault?.dc_time_constant_ms !== undefined
        ? {
            prospective_a: fault.prospective_a,
            working_voltage_v: volts,
            dc_time_constant_ms: fault.dc_time_constant_ms,
          }
        : undefined;
    const physicalCases = physicalFaultCases?.get(protective.id);
    const physicalQualification = (publication: FaultQualification | undefined, floor: boolean) =>
      automaticFault && publication && physicalCases
        ? statusOf([
            dcFaultQualification(publication, {
              ...automaticFault,
              prospective_a: publication.prospective_a,
            }),
            faultEnclosureStatus(publication.prospective_a, physicalCases, floor),
          ])
        : 'unresolved';
    const combination = qualifyTestedCombination(circuit, a, ids);
    if (combination)
      check(
        'tested-combination',
        combination.status,
        'Published combination authority applies only to exact installed contacts and reconstructed fault duties.',
        combination,
      );
    const credit =
      combination?.status === 'satisfied' &&
      combination.interruption_credit &&
      a?.use === 'primary';
    const interruptApplies = contextCovered(a?.interruption);
    const standaloneInterruption =
      automaticFault && a?.use !== 'supplemental'
        ? physicalCases
          ? physicalQualification(a?.interruption, false)
          : dcFaultQualification(a?.interruption, automaticFault)
        : compare(
            a?.use === 'supplemental'
              ? false
              : a && fault && interruptApplies
                ? fault.prospective_a.max > a.interruption.prospective_a.max
                  ? false
                  : spans(a.interruption.prospective_a, fault.prospective_a) || undefined
                : undefined,
          );
    check(
      'interruption',
      credit ? 'satisfied' : standaloneInterruption,
      'Primary interruption needs an applicable fault-current envelope and explicit source/loop evidence. Supplemental ratings cannot serve alone.',
      credit
        ? { fault, standalone_interruption: standaloneInterruption, combination }
        : (fault ?? null),
    );
    const clearing = credit
      ? combination.clearing
      : fault &&
          a?.total_clearing &&
          contextCovered(a.total_clearing) &&
          spans(a.total_clearing.prospective_a, fault.prospective_a)
        ? a.total_clearing
        : undefined;
    check(
      'clearing',
      credit
        ? 'satisfied'
        : automaticFault
          ? statusOf([
              physicalCases
                ? physicalQualification(a?.total_clearing, true)
                : dcFaultQualification(a?.total_clearing, automaticFault),
              compare(
                a?.total_clearing &&
                  fault &&
                  a.total_clearing.maximum_s <= fault.maximum_clearing_s,
              ),
            ])
          : compare(clearing && fault && clearing.maximum_s <= fault.maximum_clearing_s),
      'Qualified total clearing over both credible fault bounds is required. Melting or unrelated test points cannot establish clearing.',
      clearing ?? null,
    );
    const overload = circuit.overload;
    const overloadClearing =
      overload &&
      a?.overload_clearing &&
      contextCovered(a.overload_clearing) &&
      spans(a.overload_clearing.prospective_a, overload.current_a)
        ? a.overload_clearing
        : undefined;
    check(
      'overload',
      compare(
        overload &&
          overloadClearing &&
          overload.current_a.min > circuit.continuous_load_a &&
          overloadClearing.maximum_s <= overload.maximum_clearing_s,
      ),
      'Overload clearing uses an independently applicable envelope above continuous load.',
      overload ?? null,
    );
    const inrushTime = circuit.inrush
      ? protectorNonoperationTime(a, circuit.inrush.peak_a).minimum_s
      : undefined;
    check(
      'inrush',
      compare(
        circuit.startup_duty === 'no_additional_demand'
          ? circuit.inrush
            ? false
            : projectWitness(context, circuit.assumption_id) || undefined
          : circuit.inrush
            ? (inrushTime !== undefined && circuit.inrush.duration_s < inrushTime) || undefined
            : undefined,
      ),
      circuit.startup_duty === undefined
        ? 'Explicit inrush and an applicable minimum non-operation interval are required.'
        : 'The declared steady-load design must establish no additional startup duty in this circuit.',
      circuit.startup_duty === undefined
        ? (circuit.inrush ?? null)
        : { duty: circuit.startup_duty, inrush: circuit.inrush ?? null },
    );
    if (spec?.kind === 'fuse') {
      const holder = circuit.holder;
      if (
        !holder ||
        !context.instances.has(holder.instance_id) ||
        holder.instance_id === protective.instance_id
      ) {
        check('holder', 'unresolved', 'The installed fuse requires a separate, identified holder.');
      } else {
        const model = componentFor(holder.instance_id);
        const evidence = consume(model, 'circuit_protection', model.circuit_protection, ids);
        const candidates =
          evidence?.kind === 'fuse_holder'
            ? evidence.assemblies.filter(
                (x) => x.fuse_component_id === owned.id && x.domain === domain && usable(model, x),
              )
            : [];
        const assembly = candidates.length === 1 ? candidates[0] : undefined;
        limits.push({
          owner: holder.instance_id,
          current_a:
            assembly &&
            circuit.ambient_c !== undefined &&
            within(circuit.ambient_c, assembly.ambient_c)
              ? assembly.continuous_a
              : null,
          evidence_id: model.id + ':circuit_protection',
        });
        passivePolicyLimits.push(limits.at(-1)!.current_a);
        const geometry =
          evidence?.kind === 'fuse_holder' && spec.form_factor
            ? evidence.form_factor === spec.form_factor
            : undefined;
        check(
          'holder',
          statusOf([
            compare(evidence && evidence.kind !== 'fuse_holder' ? false : geometry),
            compare(
              assembly
                ? volts.max <= assembly.working_voltage_v &&
                    !!a &&
                    ratedOcpd! <= assembly.continuous_a &&
                    holder.mounting === assembly.mounting &&
                    holder.occupied_poles === assembly.occupied_poles
                : undefined,
            ),
            compare(
              assembly && fault && contextCovered(assembly.short_circuit)
                ? fault.prospective_a.max > assembly.assembly_sccr_a
                  ? false
                  : spans(assembly.short_circuit!.prospective_a, fault.prospective_a) || undefined
                : undefined,
            ),
            compare(
              assembly && circuit.ambient_c !== undefined
                ? within(circuit.ambient_c, assembly.ambient_c)
                : undefined,
            ),
            compare(
              domain === 'dc'
                ? true
                : assembly?.frequency_hz && circuit.ac && from.frequency_hz !== undefined
                  ? assembly.phases === circuit.ac.phases &&
                    within(from.frequency_hz, assembly.frequency_hz)
                  : undefined,
            ),
          ]),
          'Verify the exact fuse/holder pairing, form, mounting, pole use and conditional assembly SCCR.',
        );
        // A fuse has contacts, while the holder owns the line/load wire terminations.
        // The holder rating applies only on the selected fuse edge's two bindings.
        if (assembly && context.currentTerminalRatings && evidence?.kind === 'fuse_holder') {
          const path = `circuit_protection.assemblies.${evidence.assemblies.indexOf(assembly)}.termination`;
          const rating = context.qualifyTerminal(
            model,
            path,
            assembly.termination,
            projectWitness(context, circuit.assumption_id) ? circuit.ambient_c : undefined,
            ids,
          );
          evaluateRuns(rating?.rating);
        } else if (assembly && usableTerminal(model, assembly.termination))
          evaluateRuns(assembly.termination);
        else evaluateRuns();
      }
    } else evaluateRuns();
    if (
      spec?.kind === 'fuse' &&
      (!circuit.holder ||
        !context.instances.has(circuit.holder.instance_id) ||
        circuit.holder.instance_id === protective.instance_id)
    )
      evaluateRuns();

    function evaluateRuns(holderTerminal?: TerminalRating) {
      const edge = protective!;
      const expected = downstream.filter((e) => e?.kind === 'wire').map((e) => e!.id);
      const coverage =
        expected.length > 0 &&
        new Set(circuit.runs.map((r) => r.wire_edge_id)).size === circuit.runs.length &&
        expected.length === circuit.runs.length &&
        expected.every((id) => circuit.runs.some((r) => r.wire_edge_id === id));
      if (!coverage) {
        limits.push({
          owner: protectiveInstanceId,
          current_a: null,
          evidence_id: 'missing_fitted_wire_coverage',
        });
        check(
          'wire-coverage',
          'unresolved',
          'Every downstream wire in the exact selected segment needs a fitted witness.',
        );
        return;
      }
      protectionZoneInventoryKnown = true;
      const resistances: (number | undefined)[] = [];
      for (const run of circuit.runs) {
        const wire = edges.get(run.wire_edge_id)!;
        const use = (leg: ConductorLeg | undefined, side: string) => {
          const thermal = leg?.thermal;
          const rated =
            thermal &&
            assumption(thermal.assumption_id) &&
            circuit.ambient_c !== undefined &&
            thermal.ambient_c === circuit.ambient_c
              ? thermal
              : undefined;
          const ampacity =
            rated && leg && (leg.parallel_count ?? 1) === 1
              ? correctedConductorAmpacity(
                  leg,
                  (id) => projectWitness(context, id),
                  circuit.ambient_c,
                )
              : undefined;
          limits.push({
            owner: wire.id + ':' + side,
            current_a: ampacity ?? null,
            evidence_id: rated?.assumption_id ?? 'missing_conductor_basis',
            ...(rated?.service_transient &&
            projectWitness(context, rated.assumption_id) &&
            (leg?.parallel_count ?? 1) === 1
              ? { service_transient: rated.service_transient }
              : {}),
          });
          conductorRatings.push(ampacity ?? null);
          (side === 'outgoing' ? outgoingConductors : returnConductors).push({
            id: wire.id + ':' + side,
            ...(leg ? { material: leg.material } : {}),
            ...(leg?.parallel_count === undefined ? {} : { parallel_count: leg.parallel_count }),
            ...(leg?.table_installation ? { witness: leg.table_installation } : {}),
          });
          const total =
            clearing && overloadClearing
              ? Math.max(clearing.maximum_a2s, overloadClearing.maximum_a2s)
              : undefined;
          check(
            wire.id + '-' + side + '-thermal',
            statusOf([
              compare(leg && (leg.parallel_count ?? 1) === 1 ? true : undefined),
              compare(
                leg?.insulation_voltage_v !== undefined
                  ? volts.max <= leg.insulation_voltage_v
                  : undefined,
              ),
              compare(
                ampacity !== undefined
                  ? circuit.continuous_load_a <= ampacity &&
                      (ratedOcpd === undefined || ratedOcpd <= ampacity)
                  : undefined,
              ),
              compare(
                rated && total !== undefined && clearing
                  ? total <= rated.withstand_a2s &&
                      clearing.maximum_s <= rated.maximum_clearing_s &&
                      !!overloadClearing &&
                      overloadClearing.maximum_s <= rated.maximum_clearing_s
                  : undefined,
              ),
            ]),
            'Installed ampacity, insulation and fault withstand each need design evidence.',
            leg?.thermal?.ampacity_correction
              ? { leg, corrected_ampacity_a: ampacity ?? null }
              : (leg ?? null),
          );
          if (
            !leg ||
            (leg.parallel_count ?? 1) !== 1 ||
            leg.conductor_temperature_c === undefined ||
            !leg.resistance ||
            !assumption(leg.resistance.assumption_id)
          )
            return undefined;
          const r = leg.resistance;
          const temperatureFactor =
            1 +
            r.temperature_coefficient_per_c *
              (leg.conductor_temperature_c - r.reference_temperature_c);
          if (temperatureFactor <= 0) return undefined;
          const resistance = (r.resistivity_ohm_mm2_per_m * temperatureFactor) / leg.area_mm2;
          const perMetre = domain === 'ac' ? leg.ac_impedance_ohm_per_m : resistance;
          if (perMetre === undefined || perMetre < resistance) return undefined;
          const result = leg.length_m * perMetre;
          derive(
            `circuit:${edge.id}:${wire.id}:${side}:impedance`,
            domain === 'ac'
              ? 'length_m × upper impedance magnitude per metre'
              : 'length_m × rho_ref × (1 + alpha × (T - T_ref)) / area_mm²',
            leg,
            result,
            'ohm',
            [],
            [r.assumption_id],
          );
          return result;
        };
        resistances.push(use(run.outgoing, 'outgoing'));
        const returnPotential =
          domain === 'ac'
            ? 'ac_neutral'
            : circuit.breaker?.polarity === 'negative'
              ? 'dc_positive'
              : 'dc_negative';
        const returnPath = validateInstalledReturn(
          context,
          run.return_endpoints,
          run.return_link_ids,
          wire.id,
          returnPotential,
          circuit.continuous_load_a,
          clearing && overloadClearing
            ? Math.max(clearing.maximum_a2s, overloadClearing.maximum_a2s)
            : undefined,
          clearing && overloadClearing
            ? Math.max(clearing.maximum_s, overloadClearing.maximum_s)
            : undefined,
          sharedReturn,
        );
        const ends =
          run.return_endpoints?.map((id) => storagePhysicalBinding(context, id)?.instance_id) ?? [];
        const feederAnchor =
          wire.to === feederDestination ? fittedDistributionBinding(context, wire.to) : undefined;
        const downstreamInstance = (
          bindings.get(wire.to) ??
          fittedDemandBinding(context, wire.to) ??
          feederAnchor
        )?.instance_id;
        const branchInput = sourceSide.find(
          (edge) =>
            edge?.kind === 'wire' &&
            edge.to === protective?.from &&
            topology.fitted_conductors?.some(
              (candidate) =>
                candidate.wire_edge_id === edge.id &&
                candidate.fault_return_wire_edge_id === wire.id,
            ),
        );
        const localReturn =
          branchInput?.kind === 'wire'
            ? topology.source_protection?.physical_endpoints?.find(
                ({ endpoint_id }) => endpoint_id === branchInput.from,
              )?.binding_id
            : undefined;
        const localReturnInstance = localReturn
          ? bindings.get(localReturn)?.instance_id
          : undefined;
        const sourceInstances = sourceSide
          .flatMap((s) => [
            storagePhysicalBinding(context, s!.from)?.instance_id,
            storagePhysicalBinding(context, s!.to)?.instance_id,
          ])
          .filter((id) => id && id !== protectiveInstanceId);
        if (localReturnInstance) sourceInstances.push(localReturnInstance);
        const associated =
          !!downstreamInstance &&
          ends.includes(downstreamInstance) &&
          ends.some(
            (id) =>
              id !== downstreamInstance &&
              sourceInstances.includes(id) &&
              (id === localReturnInstance ||
                !declaredSourceInstances.size ||
                declaredSourceInstances.has(id)),
          );
        const returnStatus = statusOf([returnPath.status, associated ? 'satisfied' : 'unresolved']);
        protectionZoneInventoryKnown &&= returnStatus === 'satisfied';
        check(
          wire.id + '-return-path',
          returnStatus,
          associated
            ? returnPath.reason
            : 'Return endpoints must correspond to the connected equipment on the protected route.',
          { links: returnPath.links, endpoints: run.return_endpoints ?? [], associated },
        );
        for (const link of topology.return_links?.filter(
          (l) => returnPath.links.includes(l.id) && l.kind !== 'conductor',
        ) ?? []) {
          const current = returnStatus === 'satisfied' ? (link.continuous_a ?? null) : null;
          passivePolicyLimits.push(current);
          limits.push({
            owner: link.id,
            current_a: current,
            evidence_id: link.assumption_id,
          });
        }
        const resistance = use(
          assumption(run.return_basis_id) && returnStatus === 'satisfied'
            ? run.return_leg
            : undefined,
          'return',
        );
        resistances.push(
          resistance === undefined
            ? undefined
            : resistance + (returnPath.additional_resistance_ohm ?? 0),
        );
        const checkEnds = (
          leg: ConductorLeg | undefined,
          terminations: readonly Termination[] | undefined,
          returning: boolean,
        ) => {
          const endpoints = returning ? run.return_endpoints : [wire.from, wire.to];
          if (
            !leg ||
            !terminations ||
            terminations.length !== 2 ||
            !endpoints ||
            endpoints.length !== 2 ||
            new Set(endpoints).size !== 2 ||
            !endpoints.every((endpoint) => terminations.some((t) => t.endpoint_id === endpoint))
          ) {
            terminalPolicyLimits.push(null);
            for (const endpoint of endpoints ?? [wire.id])
              limits.push({
                owner: endpoint,
                current_a: null,
                evidence_id: 'missing_termination_witness',
              });
            return 'unresolved';
          }
          return statusOf(
            terminations.map((t) => {
              const requested =
                domain === 'dc'
                  ? returning === (circuit.breaker?.polarity === 'negative')
                    ? 'positive'
                    : 'negative'
                  : returning
                    ? 'ac_neutral'
                    : 'ac_line';
              const owner = `${wire.id}:${t.endpoint_id}:${t.point_id ?? 'unknown'}`;
              const incompatible = () => {
                terminalPolicyLimits.push(null);
                limits.push({
                  owner,
                  current_a: null,
                  evidence_id: 'incompatible_terminal_attachment',
                });
                return 'blocked' as const;
              };
              if (t.conductor !== requested) return incompatible();
              const binding =
                storagePhysicalBinding(context, t.endpoint_id) ??
                fittedDemandBinding(context, t.endpoint_id) ??
                (t.endpoint_id === feederDestination ? feederAnchor : undefined);
              const model = binding ? componentFor(binding.instance_id) : undefined;
              const terminalDomain = binding && context.endpointDomain(binding.id);
              if (
                returning &&
                terminalDomain &&
                ![
                  context.endpointDomain(wire.from).id,
                  context.endpointDomain(wire.to).id,
                ].includes(terminalDomain.id) &&
                // Exact route association establishes continuity to a source
                // behind a nominally equal upstream bus. Domain labels alone
                // never authorize a cross-domain return.
                !(
                  domain === 'dc' &&
                  terminalDomain.kind === 'dc' &&
                  returnStatus === 'satisfied' &&
                  run.return_endpoints?.includes(t.endpoint_id) &&
                  terminalDomain.nominal_voltage_v ===
                    context.endpointDomain(wire.from).nominal_voltage_v &&
                  sourceInstances.includes(binding.instance_id)
                )
              )
                return incompatible();
              const claim =
                t.point_id && model?.connection_points?.find((p) => p.id === t.point_id);
              const cartridge =
                model && claim && consume(model, `connection_points.${claim.id}`, claim, ids);
              if (cartridge && cartridge.connection_kind === 'cartridge_contact')
                return incompatible();
              const mapping = binding?.connection_verification;
              const mapped =
                mapping?.mapping_status === 'confirmed' &&
                assumption(mapping.assumption_id) &&
                mapping.assignments.some(
                  (x) => x.point_id === t.point_id && x.conductor === requested,
                );
              const pointOwner =
                claim &&
                binding &&
                (claim.port_id === binding.port_id ||
                  (claim.connection_kind === 'field_conductor_terminal' &&
                    binding.port_id ===
                      claim.id + '.' + (terminalDomain?.kind === 'ac' ? 'ac' : 'dc')) ||
                  model?.physical_connection_model?.groups.some(
                    (g) => g.port_id === binding.port_id && g.terminal_ids.includes(claim.id),
                  ));
              const observedPoint =
                model && pointOwner && claim
                  ? consume(model, `connection_points.${claim.id}`, claim, ids)
                  : undefined;
              const layout =
                model?.physical_connection_model && model
                  ? consume(
                      model,
                      'physical_connection_model',
                      model.physical_connection_model,
                      ids,
                    )
                  : undefined;
              const assigned =
                observedPoint?.terminal_assignment?.potential ??
                (observedPoint &&
                  layout?.terminals.find((p) => p.point_id === observedPoint.id)?.conductor);
              if (
                assigned &&
                assigned !== 'unknown' &&
                assigned !== requested &&
                !(requested === 'negative' && assigned === 'dc_common_return')
              )
                return incompatible();
              const holderSide =
                !returning && t.endpoint_id === edge.to && !!holderTerminal && !!observedPoint;
              const rating = holderSide ? holderTerminal : observedPoint?.termination_rating;
              const qualified =
                context.currentTerminalRatings &&
                !holderSide &&
                model &&
                observedPoint &&
                (mapped || (assigned && assigned !== 'unknown'))
                  ? context.qualifyTerminal(
                      model,
                      `connection_points.${observedPoint.id}.termination_rating`,
                      rating,
                      projectWitness(context, circuit.assumption_id)
                        ? circuit.ambient_c
                        : undefined,
                      ids,
                    )
                  : undefined;
              const applicableRating =
                context.currentTerminalRatings && !holderSide
                  ? qualified?.rating
                  : holderSide ||
                      (model &&
                        rating &&
                        usableTerminal(model, rating) &&
                        (mapped || (assigned && assigned !== 'unknown')))
                    ? rating
                    : undefined;
              limits.push({
                owner,
                current_a:
                  applicableRating?.continuous_a !== undefined &&
                  (!applicableRating.ambient_c ||
                    (circuit.ambient_c !== undefined &&
                      within(circuit.ambient_c, applicableRating.ambient_c)))
                    ? applicableRating.continuous_a
                    : null,
                evidence_id: holderSide
                  ? `${circuit.holder!.instance_id}:qualified_holder_assembly.termination`
                  : model && t.point_id
                    ? `${model.id}:connection_points.${t.point_id}.termination_rating.continuous_a`
                    : 'missing_terminal_authority',
                ...(applicableRating?.service_transient &&
                (!applicableRating.ambient_c ||
                  (circuit.ambient_c !== undefined &&
                    within(circuit.ambient_c, applicableRating.ambient_c))) &&
                applicableRating.domain === domain &&
                applicableRating.working_voltage_v !== undefined &&
                volts.max <= applicableRating.working_voltage_v
                  ? { service_transient: applicableRating.service_transient }
                  : {}),
              });
              terminalPolicyLimits.push(limits.at(-1)!.current_a);
              const detail = circuitTerminationChecks(
                leg,
                t,
                applicableRating,
                volts.max,
                domain,
                circuit.ambient_c,
                clearing && overloadClearing
                  ? Math.max(clearing.maximum_a2s, overloadClearing.maximum_a2s)
                  : undefined,
                circuit.continuous_load_a,
                context.currentTerminalRatings,
              );
              const state = statusOf(Object.values(detail));
              decide(
                `termination:${edge.id}:${wire.id}:${returning ? 'return' : 'forward'}:${t.endpoint_id}`,
                state,
                'installed_terminal_attributes',
                'Electrical, fitted mechanical, thermal and fault predicates are evaluated independently.',
                {
                  endpoint: t.endpoint_id,
                  point_id: t.point_id ?? null,
                  checks: detail,
                  ...(qualified
                    ? {
                        rating_applicability: qualified.scope.filter(
                          ({ conditions, status }) => conditions.length || status !== 'applicable',
                        ),
                      }
                    : {}),
                },
                ids,
                [circuit.assumption_id],
              );
              return state;
            }),
          );
        };
        check(
          wire.id + '-termination',
          statusOf([
            checkEnds(run.outgoing, run.terminations, false),
            checkEnds(run.return_leg, run.return_terminations, true),
          ]),
          'Use identified and correctly mapped terminals with verified mating, fitted torque and material/size ratings.',
        );
      }
      if (resistances.some((r) => r === undefined || !Number.isFinite(r))) {
        check(
          'drop',
          'unresolved',
          'Complete temperature-adjusted outgoing and return resistance or bounded AC impedance is required.',
        );
      } else {
        const sum = resistances.reduce<number>((total, r) => total + r!, 0),
          drop = sum * circuit.continuous_load_a;
        fittedDropV = drop;
        if (!Number.isFinite(drop))
          throw new TypeError('Installed conductor calculation exceeds numeric range');
        derive(
          `circuit:${edge.id}:voltage-drop`,
          'I × sum of fitted outgoing and return impedances',
          {
            current_a: circuit.continuous_load_a,
            loop_ohm: sum,
            runs: circuit.runs,
          },
          drop,
          'V',
          [],
          [circuit.assumption_id],
        );
        check(
          'drop',
          compare(drop <= circuit.maximum_drop_v),
          'Installed voltage drop must be within the declared design limit.',
          {
            voltage_drop_v: drop,
            maximum_drop_v: circuit.maximum_drop_v,
            loop_ohm: sum,
          },
        );
      }
    }
    const downstreamNodes = new Set([
      protective.to,
      ...downstream.flatMap((e) => [e!.from, e!.to]),
    ]);
    const shared = request.requirements.supplies.some(
      (s) =>
        s.id !== circuit.supply_id &&
        (feederEnd < 0 || !s.edge_ids.includes(protective.id)) &&
        s.edge_ids.some((id) => {
          const e = edges.get(id);
          return (
            e && (id === protective.id || downstreamNodes.has(e.from) || downstreamNodes.has(e.to))
          );
        }),
    );
    const scopeId = circuit.sizing?.standards_circuit_id;
    const defaults = request.requirements.project_default_policy;
    const independentlyBound =
      topology.fitted_route_realization?.version === 'fitted-route-refinement.v2' ||
      topology.ac_system?.requirements.standards_circuits !== undefined;
    const explicitPlan =
      !independentlyBound || scopeId ? request.requirements.standards_plan : undefined;
    const scope: StandardsCircuitScope | undefined = explicitPlan
      ? explicitPlan.circuits.find((c) => c.id === scopeId)
      : defaults
        ? { id: scopeId ?? protective.id, scope: circuit.sizing?.project_scope ?? 'branch', domain }
        : undefined;
    const plan =
      explicitPlan ??
      (defaults && scope
        ? {
            version: 'electrical-standards-plan.v1' as const,
            registry_version: registryVersion,
            installation: context.projectInstallation ?? defaults.installation,
            circuits: [scope],
            selections: [],
          }
        : undefined);
    const target = feederDestination
      ? fittedDistributionBinding(context, feederDestination)
      : bindings.get(supply.to);
    const distribution = target && componentFor(target.instance_id);
    const distributionBoundary =
      distribution &&
      context.canUse(distribution, 'product_role') &&
      distribution.product_role === 'distribution_panel';
    const scopeMatches =
      scope &&
      scope.domain === domain &&
      (circuit.sizing?.project_scope === undefined ||
        circuit.sizing.project_scope === scope.scope) &&
      (scope.nominal_voltage_v === undefined ||
        scope.nominal_voltage_v === from.nominal_voltage_v) &&
      (scope.frequency_hz === undefined || scope.frequency_hz === from.frequency_hz) &&
      (scope.phases === undefined || scope.phases === circuit.ac?.phases) &&
      (scope.ambient_c === undefined || scope.ambient_c === circuit.ambient_c) &&
      (!(scope.scope === 'feeder' || scope.scope === 'service') || distributionBoundary);
    const trained = (id: string) => projectWitness(context, id);
    const fittedScope = scope && {
      ...scope,
      ...(from.nominal_voltage_v === undefined
        ? {}
        : { nominal_voltage_v: from.nominal_voltage_v }),
      ...(from.frequency_hz === undefined ? {} : { frequency_hz: from.frequency_hz }),
      ...(circuit.ac?.phases === undefined ? {} : { phases: circuit.ac.phases }),
      ...(circuit.ambient_c === undefined ? {} : { ambient_c: circuit.ambient_c }),
    };
    const projectCategoryKnown = !!explicitPlan || circuit.sizing?.project_scope !== undefined;
    const resolvedDefault =
      fittedScope && scopeMatches && projectCategoryKnown
        ? resolveDefault(
            defaults,
            fittedScope,
            explicitPlan?.installation ?? context.projectInstallation,
            context.projectPolicyAuthority,
            trained,
          )
        : undefined;
    const dropPolicy = resolvedDefault?.active
      ? resolvedDefault.scope?.provisional_drop
      : undefined;
    const sizing = sizeInstalledCircuit(
      context,
      circuit,
      fittedDropV,
      limits,
      a,
      shared,
      dropPolicy
        ? { ...dropPolicy, policy_id: resolvedDefault!.id, version: resolvedDefault!.version }
        : undefined,
    );
    // A ride-through publication alone does not establish heat withstand for
    // unidentified fittings. Installed startup is assessed independently of
    // the ordinary load, and recurring operation needs its own qualification.
    if (circuit.inrush) {
      const startup = evaluateCircuitServiceEvent(
        {
          current_a: circuit.inrush.peak_a,
          duration_s: circuit.inrush.duration_s,
          kind: 'startup',
        },
        limits,
        a,
      );
      check(
        'inrush-fitted-withstand',
        projectWitness(context, circuit.assumption_id) &&
          startup.equipment.length &&
          startup.equipment.every((item) => item.covered)
          ? 'satisfied'
          : 'unresolved',
        'Startup must fit the applicable service-current envelope of each leg, termination and passive element.',
        { event: startup.event, equipment: startup.equipment },
      );
    }
    if (!plan && !defaults)
      decide(
        `installed-project-default:${protective.id}`,
        'unresolved',
        'project_default_missing',
        'No owner-authorized project default or explicit standards plan was supplied for this fitted circuit.',
        { scope_id: scopeId ?? null },
      );
    const standards =
      plan && fittedScope && scopeMatches
        ? applyStandards(
            plan,
            {
              circuit: fittedScope,
              cases: sizing?.designCases ?? null,
              corrected_ampacity_a:
                conductorRatings.length && conductorRatings.every((r): r is number => r !== null)
                  ? Math.min(...conductorRatings)
                  : null,
              protected_ceiling_a: sizing?.requirements.protected_ceiling_a ?? null,
              selected_ocpd_a: ratedOcpd ?? null,
              selected_ocpd_voltage_v: a?.working_voltage_v ?? null,
              ...(explicitPlan && sourceSide[0]?.kind === 'wire'
                ? {
                    measured_takeoff_length_m: topology.fitted_conductors?.find(
                      ({ wire_edge_id }) => wire_edge_id === sourceSide[0]!.id,
                    )?.outgoing.length_m,
                  }
                : {}),
              code_conductors: { outgoing: outgoingConductors, returns: returnConductors },
              ...(defaults ? { project_default: defaults } : {}),
              ...(!explicitPlan && !context.projectInstallation
                ? { project_installation_unresolved: true as const }
                : {}),
              terminal_limits_a: terminalPolicyLimits,
              passive_limits_a: passivePolicyLimits,
              ...(defaults
                ? {
                    selected_nominal_ocpd_a: a?.nominal_a ?? null,
                    ...(conductorRatings.some((value) => value !== null)
                      ? {
                          known_corrected_ampacity_a: Math.min(
                            ...conductorRatings.filter((v) => v !== null),
                          ),
                        }
                      : {}),
                    ...(sizing?.requirements.weakest_known?.current_a == null
                      ? {}
                      : {
                          weakest_known_protected_limit_a:
                            sizing.requirements.weakest_known.current_a,
                        }),
                    terminal_applicability: 'applicable' as const,
                    passive_applicability:
                      !protectionZoneInventoryKnown || shared
                        ? ('unresolved' as const)
                        : passivePolicyLimits.length
                          ? ('applicable' as const)
                          : spec?.kind === 'breaker' && external
                            ? ('not_applicable' as const)
                            : ('unresolved' as const),
                  }
                : {}),
            },
            trained,
            undefined,
            projectCategoryKnown ? context.projectPolicyAuthority : undefined,
          )
        : undefined;
    const projectDesign = circuit.protection_design;
    if (projectDesign) {
      const witnessed = projectWitness(context, projectDesign.assumption_id);
      const knownLegs = conductorRatings.filter((rating): rating is number => rating !== null);
      const knownConductor = knownLegs.length ? Math.min(...knownLegs) : null;
      const conductorComplete =
        protectionZoneInventoryKnown &&
        knownLegs.length > 0 &&
        knownLegs.length === conductorRatings.length;
      const normativeConductor = standards?.corrected_ampacity_a ?? null;
      const correctedAmpacity =
        conductorComplete && knownConductor !== null
          ? Math.min(knownConductor, normativeConductor ?? knownConductor)
          : null;
      const knownCorrected =
        knownConductor !== null && normativeConductor !== null
          ? Math.min(knownConductor, normativeConductor)
          : (knownConductor ?? normativeConductor);
      const nominal = a?.nominal_a;
      if (projectDesign.conductor_ampacity_above_nominal)
        check(
          'project-conductor-protection-ceiling',
          !witnessed || nominal === undefined
            ? 'unresolved'
            : knownCorrected !== null && knownCorrected <= nominal
              ? 'blocked'
              : correctedAmpacity === null
                ? 'unresolved'
                : 'satisfied',
          'The declared project sizing premise requires each fitted protected conductor to exceed the documented nominal protective-device current.',
          {
            project_assumption_id: projectDesign.assumption_id,
            corrected_ampacity_a: correctedAmpacity,
            known_corrected_limit_a: knownCorrected,
            selected_nominal_ocpd_a: nominal ?? null,
            fitted_leg_limits_a: conductorRatings,
          },
        );

      const requiredCurrent = sizing?.requirements.continuous_required_a ?? null;
      const equipment = [...terminalPolicyLimits, ...passivePolicyLimits];
      const equipmentRating =
        protectionZoneInventoryKnown &&
        equipment.length &&
        equipment.every((n): n is number => n !== null)
          ? Math.min(...equipment)
          : null;
      const currentLimits = {
        conductor: correctedAmpacity,
        protective_device: a?.continuous_a ?? null,
        equipment: equipmentRating,
      };
      const margins = projectDesign.margins?.map(({ target, ...preference }) => {
        if (target === 'source') {
          return {
            target,
            cases: (sizing?.requirements.evaluations ?? []).map((row) => ({
              case_id: row.id,
              ...evaluateDesignCapacityMargin(
                preference,
                witnessed && requiredCurrent !== null ? row.load_demand_a : null,
                row.source_capacity_a,
                'A',
              ),
            })),
          };
        }
        if (target === 'voltage_drop') {
          return {
            target,
            ...evaluateDesignCapacityMargin(
              preference,
              witnessed && requiredCurrent !== null ? (fittedDropV ?? null) : null,
              circuit.maximum_drop_v,
              'V',
            ),
          };
        }
        return {
          target,
          ...evaluateDesignCapacityMargin(
            preference,
            witnessed ? requiredCurrent : null,
            currentLimits[target],
            'A',
          ),
        };
      });
      if (margins?.length)
        decide(
          `installed-design-margins:${protective.id}`,
          'satisfied',
          'advisory_design_margin',
          'Configured advisory capacity preferences are calculated from the independently evaluated demand and fitted limits.',
          {
            project_assumption_id: projectDesign.assumption_id,
            authority_established: witnessed,
            margins,
          },
          sizing?.evidence ?? [],
          [projectDesign.assumption_id].filter(trained),
        );
    }
    const standardsStatus =
      plan || scopeId
        ? decide(
            `installed-standards:${protective.id}`,
            standards?.status ?? 'unresolved',
            'installed_standards_policy',
            'The edition and circuit scope determine sizing obligations. Physical protection and fault coordination use independent fitted evidence.',
            { scope_id: scopeId ?? null, scope_matches: !!scopeMatches },
            sizing?.evidence ?? [],
            [circuit.assumption_id],
            standards,
          )
        : undefined;
    const sizingStatus = decide(
      `installed-sizing:${protective.id}`,
      statusOf([sizing?.status ?? 'unresolved', ...(standardsStatus ? [standardsStatus] : [])]),
      'two_ended_circuit_sizing',
      'The maximum feasible demand and applicable weakest protected limit require both connected devices and the approved operating configuration.',
      {
        supply_id: circuit.supply_id,
        device_instance_id: protective.instance_id,
        domain,
        voltage_v: circuit.working_voltage_v,
        fault: circuit.fault ?? null,
        overload: circuit.overload ?? null,
        inrush: circuit.inrush ?? null,
      },
      sizing?.evidence ?? [],
      [circuit.assumption_id],
      sizing
        ? {
            requirements: sizing.requirements,
            voltage_drop: sizing.voltage_drop,
            drop_budget_v: sizing.drop_budget_v,
            selected_continuous_a: sizing.selected_continuous_a,
            ...(a?.nominal_a === undefined ? {} : { selected_nominal_a: a.nominal_a }),
            ...(plan ? { operating_status: sizing.status } : {}),
            ...(sizing.diversity ? { diversity: sizing.diversity } : {}),
            ...(sizing.serviceEvents.length ? { service_events: sizing.serviceEvents } : {}),
            ...(standards?.protection_first
              ? {
                  protection_first: {
                    design_load_a: standards.design_demand_a,
                    governing_protection_minimum_a: standards.ocpd.minimum_a,
                    qualified_device_continuous_a: sizing.selected_continuous_a,
                    ...standards.protection_first,
                    corrected_installed_ampacity_a: standards.corrected_ampacity_a,
                    statutory_upper_bound_a: standards.rule_ocpd_ceiling_a,
                  },
                }
              : {}),
          }
        : undefined,
    );
    // Only downstream bounded continuity is graded here. Exposure on the
    // line side requires separate rated zones and is never inherited.
    const zoneStatus = decide(
      `installed-zone:${protective.id}`,
      statusOf([
        ...states,
        ...(upstreamExposures.length ||
        shared ||
        downstream.some((e) => e?.kind === 'conductive') ||
        circuit.sizing?.backfeed !== 'excluded'
          ? ['unresolved' as const]
          : []),
      ]),
      'installed_protection_zone',
      'Source-side paths, additional supplies and backfeed require independent protection coverage.',
      {
        source_side_exposed: upstreamExposures,
        source_side_limits: exposedLimits,
        downstream: downstream.map((e) => ({
          id: e!.id,
          coverage:
            e!.kind === 'wire' &&
            !shared &&
            circuit.sizing?.backfeed === 'excluded' &&
            statusOf(states) === 'satisfied'
              ? 'bounded_scoped_evidence'
              : 'unproven',
        })),
        selected_returns: circuit.runs.flatMap((r) => r.return_link_ids ?? []),
        shared,
        backfeed: circuit.sizing?.backfeed ?? 'unknown',
      },
      ids,
      [circuit.assumption_id],
    );
    results.set(protective.id, {
      status: statusOf(states),
      zone: zoneStatus,
      sizing: sizingStatus,
      circuit,
      ...(combination ? { tested_combination: combination } : {}),
      ...(a && external && a.use === 'primary'
        ? { protection_application: { application: a, component_id: owned.id } }
        : {}),
      ...(upstreamExposures.length &&
      !shared &&
      downstream.every((e) => e?.kind !== 'conductive') &&
      circuit.sizing?.backfeed === 'excluded' &&
      statusOf(states) === 'satisfied'
        ? { deferred_exposures: upstreamExposures }
        : {}),
    });
  }
  return results;
}
