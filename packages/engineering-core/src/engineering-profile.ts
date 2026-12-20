import Ajv2020 from 'ajv/dist/2020.js';
import { authoredProtectionPropertyId } from './authored-protection.js';
import { parseSourceGroundedDraft, type SourceGroundedDraft } from './source-grounded-draft.js';
import addFormats from 'ajv-formats';
import schema from '../../../data/schemas/engineering-profile.schema.json' with { type: 'json' };
import {
  sourcePropertyContract,
  qualifyEngineeringProperty,
} from './qualified-engineering-properties.js';
import { functionalModelErrors, type FunctionalEngineeringModel } from './engineering-functions.js';

export const ENGINEERING_PROFILE_VERSION = 'engineering-profile.v1';
export const ENGINEERING_ENVELOPE_RULE = 'engineering-envelope.v2';
export type EngineeringStatus = 'ELIGIBLE' | 'BLOCKED' | 'UNRESOLVED';
export interface EngineeringEvidence {
  id: string;
  source_url: string;
  publisher: string;
  model: string;
  manufacturer_revision: string | null;
  retrieved_at: string;
  locator: string;
  source_digest: string | null;
  statement: string;
  conditions: string[];
  origin: 'source_stated' | 'synthetic' | 'engineering_interpretation';
  rights: 'metadata_and_limited_facts_only' | 'project_authored';
  human_interpretation?: {
    version: 'engineering-profile-adjudication.v1' | 'engineering-profile-adjudication.v2';
    event_id: string;
    fact_id: string;
    source_document_revision: string | null;
    source_unit: string;
    quantity?: string;
  };
}
/** Values stay in published units. Coefficient conversion belongs to a traced
 * calculation, never to a silent rewriting of the manufacturer observation. */
export interface EngineeringValue<U extends string = string> {
  value: number;
  unit: U;
  evidence_ids: string[];
}
export interface EngineeringCoefficient {
  value: number;
  unit: 'percent/K' | 'fraction/K' | 'V/K' | 'A/K' | 'W/K';
  cell_domain_c?: { min: number; max: number };
  evidence_ids: string[];
}
export type PvQuantity = 'voc' | 'vmp' | 'isc' | 'imp' | 'pmax';
export interface PvReference {
  voc_v?: EngineeringValue<'V'>;
  vmp_v?: EngineeringValue<'V'>;
  isc_a?: EngineeringValue<'A'>;
  imp_a?: EngineeringValue<'A'>;
  pmax_w?: EngineeringValue<'W'>;
  reference_cell_c?: EngineeringValue<'degC'>;
  irradiance_w_m2?: EngineeringValue<'W/m2'>;
  spectrum?: { value: string; evidence_ids: string[] };
  coefficients?: Partial<Record<PvQuantity, EngineeringCoefficient>>;
  uncertainty_fraction?: Partial<Record<PvQuantity, EngineeringValue<'fraction'>>>;
  max_system_v?: EngineeringValue<'V'>;
  max_series_fuse_a?: EngineeringValue<'A'>;
  max_reverse_current_a?: EngineeringValue<'A'>;
  max_reverse_withstand_a2s?: EngineeringValue<'A2s'>;
  maximum_series_modules?: EngineeringValue<'count'>;
  maximum_parallel_strings?: EngineeringValue<'count'>;
}

/** Installation-qualified controller-wide limits apply across every active
 * tracker. Grouping alone conveys neither electrical isolation nor limits. */
export interface PvControllerLimits {
  maximum_total_input_w?: EngineeringValue<'W'>;
  maximum_total_operating_a?: EngineeringValue<'A'>;
  maximum_total_isc_a?: EngineeringValue<'A'>;
  maximum_battery_backfeed_a?: EngineeringValue<'A'>;
  tracker_inputs_isolated?: { value: boolean; evidence_ids: string[] };
  output_clipping?: { value: boolean; evidence_ids: string[] };
}
export interface PvTracker {
  id: string;
  terminal_ids?: string[];
  evidence_ids: string[];
  grouping_status: 'source_supported' | 'unresolved';
  input_sharing?: 'permitted' | 'prohibited';
  absolute_voc_v?: EngineeringValue<'V'>;
  operating_max_v?: EngineeringValue<'V'>;
  /** Proposed quantity, not proof. The consumer independently checks basis
   * provenance; current durable production adjudication has no basis member. */
  operating_max_basis?: 'voc_envelope' | 'vmp_envelope' | 'source_defined_unmodeled';
  /** Opt-in source row replay. Engineering use still requires the content-bound
   * canonical record and publication lineage for this exact voltage value. */
  operating_max_basis_evidence?: 'pv-operating-voltage-basis.v1';
  operating_min_v?: EngineeringValue<'V'>;
  start_headroom_v?: EngineeringValue<'V'>;
  run_headroom_v?: EngineeringValue<'V'>;
  restart_headroom_v?: EngineeringValue<'V'>;
  max_isc_a?: EngineeringValue<'A'>;
  max_imp_a?: EngineeringValue<'A'>;
  terminal_limits?: {
    id: string;
    max_isc_a?: EngineeringValue<'A'>;
    max_imp_a?: EngineeringValue<'A'>;
  }[];
  power_limits?: {
    battery_nominal_v: EngineeringValue<'V'>;
    max_pmax_w: EngineeringValue<'W'>;
    clipping: 'permitted' | 'prohibited';
    evidence_ids: string[];
  }[];
}
export interface SharedCapacity {
  id: string;
  mode: string;
  path_ids: string[];
  unit: 'W' | 'VA' | 'A';
  limit: number;
  evidence_ids: string[];
  battery_count?: number;
  temperature_c?: { min: number; max: number };
  unresolved_conditions?: string[];
  excluded_path_pairs?: [string, string][];
  accounting: 'boundary_demand_includes_losses';
}
export interface AcMode {
  id: string;
  kind: 'inversion' | 'bypass';
  evidence_ids: string[];
  relationship?: 'single_phase' | 'split_phase' | 'same_phase_legs';
  line_neutral_v?: EngineeringValue<'V'>;
  line_line_v?: EngineeringValue<'V'>;
  source_required?: boolean;
  leg_limits_a?: { L1?: EngineeringValue<'A'>; L2?: EngineeringValue<'A'> };
  neutral_limit_a?: EngineeringValue<'A'>;
  neutral_evidence_ids?: string[];
  grounding_evidence_ids?: string[];
}
export interface AssemblyRequirement {
  component_id: string;
  model: string;
  compatible_revision: string | null;
  relationship: 'required' | 'included' | 'optional';
  min_count: number;
  max_count: number;
  modes?: string[];
  protocol?: string;
  evidence_ids: string[];
}
export interface EngineeringProfile {
  schema_version: typeof ENGINEERING_PROFILE_VERSION;
  component_id: string;
  model: string;
  manufacturer_revision: string | null;
  evidence: EngineeringEvidence[];
  pv?: PvReference;
  trackers?: PvTracker[];
  pv_controller_limits?: PvControllerLimits;
  shared_capacity?: SharedCapacity[];
  shared_capacity_inventory?: { mode: string; group_ids: string[]; evidence_ids: string[] }[];
  ac_modes?: AcMode[];
  assembly?: AssemblyRequirement[];
  battery_operating?: BatteryOperating;
  instrumentation?: Instrumentation;
  source_specification?: SourceGroundedDraft;
  /** Explicit typed references into the immutable conditional source facts.
   * Bindings preserve every condition and do not confer human review authority. */
  property_bindings?: { property_id: string; fact_id: string }[];
  /** Opt-in source-bound functional proposal; no historical draft is migrated. */
  functional_model?: FunctionalEngineeringModel;
}

/** Allowed operating ranges are not BMS trip/recovery thresholds. Unknown
 * temperature location and heater state are explicit, never inferred from the
 * product family or the caller's ambient temperature. No curve interpolation. */
export interface BatteryOperating {
  version: 'battery-operating.v1';
  charge_range?: BatteryTemperatureRange;
  discharge_range?: BatteryTemperatureRange;
  series_permission?: BankPermission;
  parallel_permission?: BankPermission;
  bms_cutoffs?: {
    operation: 'charge' | 'discharge';
    threshold_c: number;
    recovery_c?: number;
    measurement_point: 'battery_cell' | 'ambient' | 'unknown';
    evidence_ids: string[];
  }[];
}
export interface BatteryTemperatureRange {
  min_c: number;
  max_c: number;
  unit: 'degC';
  measurement_point: 'battery_cell' | 'ambient' | 'unknown';
  prerequisite: 'after_heating' | 'none' | 'unknown';
  /** Binds native publication grammar to exact retained and verified evidence. */
  source_basis_evidence?: 'battery-operating-publication.v1' | 'battery-operating-publication.v2';
  evidence_ids: string[];
}
export interface BankPermission {
  max_count: number;
  requires_matched_bank: boolean | null;
  evidence_ids: string[];
  unmodeled_conditions?: string[];
}
/** A published percentage with no denominator stays unknown. Shunt transfer and
 * instrument supply/throughput are separate contracts; neither is protection. */
export interface Instrumentation {
  version: 'instrumentation.v1';
  accuracy?: {
    quantity: 'current' | 'voltage';
    electrical_domain: 'dc' | 'ac' | 'unknown';
    domain_evidence_ids?: string[];
    percent: number;
    basis: 'reading' | 'full_scale' | 'unknown';
    required_shunt_a?: number;
    required_shunt_drop_mv?: number;
    range?: { min: number; max: number };
    temperature_c?: { min: number; max: number };
    evidence_ids: string[];
  }[];
  shunt?: {
    nominal_current_a: number;
    nominal_drop_mv: number;
    electrical_domain: 'dc' | 'ac' | 'unknown';
    domain_evidence_ids?: string[];
    /** Nominal A/mV transfer does not establish this separate measurement limit. */
    max_measurement_current_a?: EngineeringValue<'A'>;
    evidence_ids: string[];
  };
}

const Ajv = Ajv2020 as unknown as new (options: object) => {
  compile(schema: unknown): ((value: unknown) => boolean) & { errors?: unknown };
};
const ajv = new Ajv({ allErrors: true, strict: false, strictNumbers: true });
(addFormats as unknown as (value: unknown) => void)(ajv);
const validate = ajv.compile(schema);

export function engineeringProfileErrors(input: unknown): string[] {
  if (!validate(input)) return [JSON.stringify(validate.errors)];
  const p = input as EngineeringProfile;
  const errors: string[] = [];
  errors.push(...functionalModelErrors(p));
  if (
    new Set(p.property_bindings?.map((b) => b.fact_id)).size !== (p.property_bindings?.length ?? 0)
  )
    errors.push('Competing engineering property bindings');
  for (const b of p.property_bindings ?? []) {
    const f = p.source_specification?.facts.find((f) => f.id === b.fact_id);
    const contract = f && sourcePropertyContract(f.quantity, f.normalized.unit);
    const expectedProperty =
      contract?.protection_observation && f && p.source_specification
        ? authoredProtectionPropertyId(p.source_specification, f)
        : contract?.id;
    if (!f || !contract || expectedProperty !== b.property_id)
      errors.push('Foreign/unknown engineering property binding');
    else if (f.engineering_use === 'source_support_only')
      errors.push('Source support alone cannot supply an engineering property binding');
    else {
      const assessment = qualifyEngineeringProperty(
        f,
        contract.protection_observation ? 'functional-v1' : 'legacy-v1',
      );
      const structural = assessment.representation_errors;
      if (structural.length)
        errors.push('Invalid engineering property binding: ' + structural.join('; '));
      if (
        contract.protection_observation &&
        (!assessment.typed ||
          !p.source_specification?.product.role_proposal?.protection?.property_fact_ids.includes(
            f.id,
          ))
      )
        errors.push('Protection property lacks a qualified, explicitly selected interpretation');
    }
  }
  if (p.source_specification) {
    try {
      const d = parseSourceGroundedDraft(p.source_specification);
      if (
        d.product.id !== p.component_id ||
        d.product.model !== p.model ||
        d.product.hardware_revision !== p.manufacturer_revision
      )
        errors.push('Foreign source specification owner');
    } catch (error) {
      errors.push((error as Error).message);
    }
  }
  const evidence = new Map(p.evidence.map((e) => [e.id, e]));
  if (evidence.size !== p.evidence.length) errors.push('Duplicate evidence identity');
  for (const e of p.evidence) {
    if (e.model !== p.model || e.manufacturer_revision !== p.manufacturer_revision)
      errors.push(`Evidence ${e.id}: wrong exact model/revision ownership`);
    if (e.origin === 'synthetic' && e.rights !== 'project_authored')
      errors.push(`Evidence ${e.id}: synthetic rights mismatch`);
    if (
      e.origin === 'engineering_interpretation' &&
      (!p.source_specification?.product.role_proposal?.source_fact_ids.includes(e.id) ||
        e.human_interpretation)
    )
      errors.push(`Evidence ${e.id}: engineering-role interpretation ownership mismatch`);
  }
  const visit = (v: unknown, path: string) => {
    if (!v || typeof v !== 'object') return;
    const r = v as Record<string, unknown>;
    for (const [k, child] of Object.entries(r)) {
      if (k.endsWith('evidence_ids') && Array.isArray(child)) {
        for (const id of child)
          if (!evidence.has(String(id))) errors.push(`${path}.${k}: missing evidence ${id}`);
      } else if (k !== 'evidence') visit(child, `${path}.${k}`);
    }
    if (typeof r.min === 'number' && typeof r.max === 'number' && r.min > r.max)
      errors.push(`${path}: reversed range`);
  };
  visit(p, 'profile');
  for (const list of [p.trackers, p.shared_capacity, p.ac_modes]) {
    if (list && new Set(list.map((x) => x.id)).size !== list.length)
      errors.push('Duplicate contract ID');
  }
  const terminals = p.trackers?.flatMap((t) => t.terminal_ids ?? []) ?? [];
  if (new Set(terminals).size !== terminals.length)
    errors.push('A terminal cannot belong to two trackers');
  for (const t of p.trackers ?? [])
    for (const l of t.terminal_limits ?? [])
      if (!t.terminal_ids?.includes(l.id)) errors.push(`Tracker ${t.id}: foreign terminal limit`);
  for (const t of p.trackers ?? [])
    if (t.grouping_status === 'source_supported' && !t.terminal_ids?.length)
      errors.push(`Tracker ${t.id}: source-supported grouping requires explicit terminals`);
  for (const mode of p.ac_modes ?? [])
    if (mode.kind === 'bypass' && mode.source_required === false)
      errors.push(`Mode ${mode.id}: bypass cannot assert source independence`);
  for (const g of p.shared_capacity ?? [])
    for (const pair of g.excluded_path_pairs ?? [])
      if (pair.some((id) => !g.path_ids.includes(id)))
        errors.push(`Capacity ${g.id}: foreign excluded path`);
  for (const a of p.assembly ?? [])
    if (a.min_count > a.max_count) errors.push('Reversed assembly count');
  if (
    new Set(p.shared_capacity_inventory?.map((i) => i.mode)).size !==
    (p.shared_capacity_inventory?.length ?? 0)
  )
    errors.push('Duplicate capacity inventory mode');
  for (const i of p.shared_capacity_inventory ?? []) {
    const actual = (p.shared_capacity ?? [])
      .filter((g) => g.mode === i.mode)
      .map((g) => g.id)
      .sort();
    if (
      new Set(i.group_ids).size !== i.group_ids.length ||
      JSON.stringify([...i.group_ids].sort()) !== JSON.stringify(actual)
    )
      errors.push('Capacity inventory must identify exactly all declared mode groups');
  }
  for (const u of Object.values(p.pv?.uncertainty_fraction ?? {}))
    if (u && u.value >= 1) errors.push('Fractional uncertainty must be below one');
  for (const r of [p.battery_operating?.charge_range, p.battery_operating?.discharge_range])
    if (r && r.min_c > r.max_c) errors.push('Reversed battery temperature range');
  if (
    new Set(p.instrumentation?.accuracy?.map((a) => a.quantity)).size !==
    (p.instrumentation?.accuracy?.length ?? 0)
  )
    errors.push('Competing instrumentation accuracy quantities');
  for (const q of [
    p.pv?.voc_v,
    p.pv?.vmp_v,
    p.pv?.isc_a,
    p.pv?.imp_a,
    p.pv?.pmax_w,
    p.pv?.irradiance_w_m2,
  ])
    if (q && q.value <= 0) errors.push('PV reference quantities must be positive');
  return errors;
}

/** No historical migration: callers explicitly author v1 over retained evidence.
 * Parsing returns an owned snapshot so a UI cannot mutate evaluation inputs. */
export function parseEngineeringProfile(input: unknown): EngineeringProfile {
  const errors = engineeringProfileErrors(input);
  if (errors.length) throw new Error(errors.join('; '));
  return JSON.parse(JSON.stringify(input)) as EngineeringProfile;
}
