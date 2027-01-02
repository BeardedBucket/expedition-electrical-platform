import { qualifiedEngineeringProperties } from './engineering-property-definitions.js';
import Ajv2020 from 'ajv/dist/2020.js';
import schema from '../../../data/schemas/source-grounded-draft.schema.json' with { type: 'json' };
import { sameEngineeringValue } from './engineering-value.js';

export type DraftValue =
  number | string | boolean | { min: number; max: number } | { x: number; y: number; z: number };
export interface SourceGroundedDraft {
  version: 'source-grounded-draft.v1' | 'source-grounded-draft.v2';
  assertion_basis?: 'reviewed-source-assertions.v1';
  authority: 'codex_prepared_unreviewed';
  product: {
    id: string;
    manufacturer: string;
    model: string;
    manufacturer_part_number: string | null;
    hardware_revision: string | null;
    role_proposal?: {
      product_role:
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
        | 'distribution_panel'
        | 'monitor'
        | 'load'
        | 'other';
      category: string;
      source_fact_ids: string[];
      protection?: {
        version: 'authored-protection.v1';
        base_proposal_digest: string;
        source_review_snapshot: string;
        use: 'primary' | 'supplemental' | 'passive';
        domains: ('ac' | 'dc')[];
        poles: number;
        evidence_fact_ids: string[];
        property_fact_ids: string[];
        interruption_bases?: { fact_id: string; basis: 'ultimate' | 'ac_symmetrical_rms' }[];
      };
    };
  };
  intended_use: string;
  sources: {
    id: string;
    url: string;
    publisher: string;
    /** A retained capture for read-only comparison, never a publication assertion. */
    publication_pending?: true;
    /** An independently reviewed distribution mandate carries no editorial
     * authority. Preserve the exact publication and acquisition even when
     * the distributor is also the named issuer or the product manufacturer. */
    distribution_binding?: {
      manufacturer: string;
      distributor: string;
      acquisition_digest: string;
      publication_digest: string;
    };
    /** For an exact printed issuer distinct from the intake label. Authoring
     * rechecks this contract against the selected retained acquisition. */
    issuer_binding?: {
      manufacturer: string;
      fact_digest: string;
      publisher_locator: string;
    };
    /** Exact site and product label, never a corporate issuer or a grant
     * of verified distribution. Retain both the SKU and brand witnesses. */
    site_label_binding?: {
      manufacturer: string;
      fact_digest: string;
      publisher_locator: string;
      brand_locator: string;
      sku_locator: string;
    };
    retrieved_at: string;
    content_digest: string;
    document_revision: string | null;
    model: string;
    identity_locator: string;
    rights: 'metadata_and_limited_facts_only';
    redistribution_grant: 'not_established';
  }[];
  facts: SourceGroundedFact[];
  holds: string[];
  ports?: {
    id: string;
    label: string;
    domain: 'dc' | 'ac';
    direction: 'input' | 'output' | 'bidirectional';
    /** v2 physical grouping may be known before an unconditional voltage is
     * established. Omission preserves that unknown and supplies no rating.
     * A supplied voltage still requires its exact independent source premise. */
    voltage_v?: number | { min: number; max: number };
    source_fact_ids: string[];
  }[];
  power_paths?: { id: string; from_port: string; to_port: string; source_fact_ids: string[] }[];
}
export interface SourceGroundedFact {
  id: string;
  quantity: string;
  basis:
    | 'nominal'
    | 'rated'
    | 'absolute'
    | 'operating'
    | 'continuous'
    | 'peak'
    | 'typical'
    | 'recommended'
    | 'measurement'
    | 'body'
    | 'installation'
    | 'descriptive'
    | 'protection';
  mode: string;
  direction: 'input' | 'output' | 'bidirectional' | 'none' | 'unknown';
  electrical_domain: 'dc' | 'ac' | 'none' | 'unknown';
  original: {
    value: string;
    unit: string;
    presentation: 'source_literal' | 'source_value_reconstruction' | 'authored_summary';
    /** Exact publisher text; distinct from reconstructed numeric/semantic value. */
    source_literal?: string;
  };
  normalized: { value: DraftValue; unit: string };
  normalization:
    | 'identity'
    | 'symmetric_range'
    | 'cm_to_mm'
    | 'kvdc_to_vdc'
    | 'in_to_mm'
    | 'lb_to_kg'
    | 'kwh_to_wh'
    | 'ma_to_a'
    | 'a_to_ma'
    | 'percent_to_fraction'
    | 'minutes_to_seconds'
    | 'percent_per_celsius_to_percent_per_kelvin'
    | 'fahrenheit_to_celsius';
  source_id: string;
  locator: string;
  context_digest: string;
  conditions: { key: string; value: DraftValue; unit: string }[];
  unresolved_conditions: string[];
  /** Explanations are display-only. Unresolved legacy holds remain additive. */
  scope?: {
    version: 'source-scope.v1';
    use: 'declared' | 'nominal_reference' | 'nominal_clipping_power';
    /** A reviewed electrical role on this assertion, never a pin assignment.
     * Absent in historical releases, which retain their original grouping gate. */
    electrical_interface?:
      | 'charge_controller.input'
      | 'charge_controller.battery'
      | 'distribution.input'
      | 'inverter.input';
    explanations: string[];
    restrictions: {
      reason:
        | 'model_conflict'
        | 'source_conflict'
        | 'missing_condition'
        | 'unresolved_duty'
        | 'marking_only'
        | 'unsupported_use'
        | 'ambiguous_scope';
      detail: string;
    }[];
  };
  disposition: 'typed_consumer' | 'retained_source_fact' | 'evidence_ambiguity';
  /** Admission can retain the original fact to witness a physical group or
   * other reviewed relationship without releasing its engineering value. */
  engineering_use?: 'source_support_only';
}
// The supported function and the direction of the selected rating must agree.
// A generic discharge limit alone cannot prove an optional load output.
export function electricalRatingRole(quantity: string, direction: string, domain: string) {
  if (domain !== 'dc') return;
  if (
    direction === 'output' &&
    (quantity === 'rated_charge_current' || quantity === 'charge_power_limit')
  )
    return 'charge_controller.battery' as const;
  if (direction === 'input') {
    if (quantity === 'supply_voltage_ceiling') return 'distribution.input' as const;
    if (quantity === 'continuous_dc_draw' || quantity === 'no_load_current_less_than')
      return 'inverter.input' as const;
  }
  return;
}

// Structural witnesses (e.g. a terminal drawing) may survive a narrower
// release. An unsupported rating cannot become a numerical or topology premise
// through a second projection that happens to recognise its quantity.
export function restrictedSourceFact(fact: SourceGroundedFact) {
  const scope = fact.scope;
  if (scope?.restrictions.length) return true;
  if (fact.basis !== 'rated' && (!scope || scope.use === 'declared')) return false;
  return !qualifiedEngineeringProperties.some(
    (d) =>
      d.quantities.includes(fact.quantity) &&
      d.unit === fact.normalized.unit &&
      d.bases.includes(fact.basis) &&
      (!scope || scope.use === 'declared' || scope.use === d.functional_scope_guard),
  );
}
export function sourceEvidenceOnly(fact: SourceGroundedFact) {
  return fact.engineering_use === 'source_support_only' || restrictedSourceFact(fact);
}

/** A retained restriction cannot supply a competing limit. Nor should
 * dropping it from a numerical projection turn a genuine source conflict
 * into permission. Compare within this product and this quantity. Proven
 * disjoint points (e.g. 12 V vs 24 V) are independent. Never treat absent
 * conditions as evidence of disjoint scope or pick a more favorable value.
 * The map contains witness IDs only, never a replacement engineering value. */
export function heldSourceConflicts(facts: readonly SourceGroundedFact[]) {
  const result = new Map<string, string[]>();
  const held = facts.filter((f) => sourceEvidenceOnly(f) || f.disposition === 'evidence_ambiguity');
  if (!held.length) return result;
  const separated = (a: DraftValue, b: DraftValue) => {
    const bounds = (v: DraftValue) =>
      typeof v === 'number'
        ? { min: v, max: v }
        : typeof v === 'object' && 'min' in v
          ? v
          : undefined;
    const left = bounds(a),
      right = bounds(b);
    if (left && right) return left.max < right.min || right.max < left.min;
    if (typeof a === 'boolean' && typeof b === 'boolean') return a !== b;
    return (
      typeof a === 'string' &&
      typeof b === 'string' &&
      !!a.trim() &&
      !!b.trim() &&
      a !== 'unknown' &&
      b !== 'unknown' &&
      a !== b
    );
  };
  for (const selected of facts) {
    if (sourceEvidenceOnly(selected) || selected.disposition === 'evidence_ambiguity') continue;
    if (
      typeof selected.normalized.value !== 'number' &&
      selected.quantity !== 'reference_spectrum' &&
      !(typeof selected.normalized.value === 'object' && 'min' in selected.normalized.value)
    )
      continue;
    const claims = held.filter((candidate) => {
      if (
        candidate.quantity !== selected.quantity ||
        candidate.normalized.unit !== selected.normalized.unit ||
        sameEngineeringValue(candidate.normalized, selected.normalized)
      )
        return false;
      if (
        selected.mode !== candidate.mode &&
        ![selected.mode, candidate.mode].some((m) => m === 'all' || m === 'unknown')
      )
        return false;
      if (
        selected.direction !== candidate.direction &&
        [selected.direction, candidate.direction].every((d) => d === 'input' || d === 'output')
      )
        return false;
      if (
        selected.electrical_domain !== candidate.electrical_domain &&
        [selected.electrical_domain, candidate.electrical_domain].every(
          (d) => d === 'ac' || d === 'dc',
        )
      )
        return false;
      if (selected.basis !== candidate.basis && !selected.quantity.startsWith('pv_')) return false;
      return !selected.conditions.some((a) =>
        candidate.conditions.some(
          (b) => a.key === b.key && a.unit === b.unit && separated(a.value, b.value),
        ),
      );
    });
    if (claims.length) result.set(selected.id, claims.map((c) => c.id).sort());
  }
  return result;
}
const Ajv = Ajv2020 as unknown as new (options: object) => {
  compile(schema: unknown): (value: unknown) => boolean;
};
const valid = new Ajv({ strict: false, strictNumbers: true }).compile(schema);

/** Structural/evidence identity validation does not establish semantic truth.
 * No migration, source inference, status upgrade or unspecified unit conversion.
 * Original literals/units survive; normalization is a declared reproducible step. */
export function parseSourceGroundedDraft(raw: unknown): SourceGroundedDraft {
  if (!valid(raw)) throw Error('Invalid source-grounded draft schema');
  const d = raw as SourceGroundedDraft;
  if (
    new Set(d.sources.map((s) => s.id)).size !== d.sources.length ||
    new Set(d.facts.map((f) => f.id)).size !== d.facts.length
  )
    throw Error('Duplicate draft source/fact');
  for (const f of d.facts) {
    if (
      f.scope?.electrical_interface &&
      (d.version !== 'source-grounded-draft.v2' ||
        f.scope.use !== 'declared' ||
        (f.scope.electrical_interface === 'charge_controller.input'
          ? f.quantity !== 'supported_function' ||
            !['solarcontroller', 'mppt'].includes(String(f.normalized.value)) ||
            f.basis !== 'descriptive' ||
            f.direction !== 'none' ||
            f.electrical_domain !== 'none'
          : electricalRatingRole(f.quantity, f.direction, f.electrical_domain) !==
            f.scope.electrical_interface))
    )
      throw Error('Electrical role disagrees with the source rating: ' + f.id);
  }
  const role = d.product.role_proposal;
  if (
    role &&
    (new Set(role.source_fact_ids).size !== role.source_fact_ids.length ||
      role.source_fact_ids.some((id) => !d.facts.some((f) => f.id === id)))
  )
    throw Error('Missing/duplicate proposed-role source evidence');
  const protection = role?.protection;
  if (role && ['fuse', 'breaker', 'fuse_holder'].includes(role.product_role) !== !!protection)
    throw Error('Protection role requires its bounded engineering interpretation');
  if (protection && role) {
    const premises = new Set(protection.evidence_fact_ids);
    const owners = new Set(role.source_fact_ids);
    if (
      role.category !== 'protection' ||
      (protection.use === 'passive') !== (role.product_role === 'fuse_holder') ||
      !Number.isSafeInteger(protection.poles) ||
      d.ports !== undefined ||
      d.power_paths !== undefined ||
      owners.size !== 1 ||
      d.facts.some(
        (f) =>
          owners.has(f.id) &&
          (f.quantity !== 'supported_function' ||
            f.normalized.value !== role.product_role ||
            f.original.presentation !== 'authored_summary' ||
            f.disposition !== 'retained_source_fact'),
      ) ||
      [...premises].some((id) => owners.has(id) || !d.facts.some((f) => f.id === id)) ||
      protection.property_fact_ids.some((id) => !premises.has(id)) ||
      (protection.interruption_bases &&
        (new Set(protection.interruption_bases.map((item) => item.fact_id)).size !==
          protection.interruption_bases.length ||
          protection.interruption_bases.some(
            (item) =>
              !protection.property_fact_ids.includes(item.fact_id) ||
              !d.facts.some(
                (f) =>
                  f.id === item.fact_id &&
                  f.quantity === 'breaking_capacity' &&
                  (item.basis !== 'ac_symmetrical_rms' || f.electrical_domain === 'ac'),
              ),
          )))
    )
      throw Error(
        'Protection interpretation needs distinct source premises, properties and a role decision',
      );
  }
  for (const s of d.sources) {
    if (
      s.model !== d.product.model ||
      (s.publication_pending &&
        (s.publisher !== 'unresolved' ||
          d.version !== 'source-grounded-draft.v2' ||
          !!s.issuer_binding ||
          !!s.site_label_binding ||
          !!s.distribution_binding)) ||
      (s.issuer_binding && s.site_label_binding) ||
      (s.distribution_binding &&
        (d.version !== 'source-grounded-draft.v2' ||
          s.site_label_binding !== undefined ||
          s.distribution_binding.manufacturer !== d.product.manufacturer ||
          (!s.issuer_binding &&
            s.publisher !== s.distribution_binding.distributor &&
            s.publisher !== d.product.manufacturer))) ||
      (s.issuer_binding || s.site_label_binding
        ? d.version !== 'source-grounded-draft.v2' ||
          (s.issuer_binding ?? s.site_label_binding)!.manufacturer !== d.product.manufacturer
        : !s.publication_pending &&
          !s.distribution_binding &&
          s.publisher !== d.product.manufacturer) ||
      !Number.isFinite(Date.parse(s.retrieved_at)) ||
      new URL(s.url).protocol !== 'https:'
    )
      throw Error('Foreign source identity or invalid locator');
  }
  for (const f of d.facts) {
    if (!d.sources.some((s) => s.id === f.source_id && s.content_digest === f.context_digest))
      throw Error('Missing source ownership or whole-context digest mismatch');
    // Basis is part of the retained observation. Only a matching engineering
    // contract can consume it. The schema keeps v1 closed to rated observations.
    const n = f.normalized.value;
    if (typeof n === 'object' && 'min' in n && n.min > n.max) throw Error('Reversed draft range');
    if (new Set(f.conditions.map((c) => c.key)).size !== f.conditions.length)
      throw Error('Competing source conditions');
    if (
      f.conditions.some(
        (c) => typeof c.value === 'object' && 'min' in c.value && c.value.min > c.value.max,
      )
    )
      throw Error('Reversed source condition range');
    if (f.normalization === 'symmetric_range') {
      const parts = /^(-?\d+(?:\.\d+)?)\s*±\s*(\d+(?:\.\d+)?)$/.exec(f.original.value);
      if (
        !parts ||
        typeof n !== 'object' ||
        !('min' in n) ||
        n.min !== Number(parts[1]) - Number(parts[2]) ||
        n.max !== Number(parts[1]) + Number(parts[2]) ||
        f.original.unit !== f.normalized.unit
      )
        throw Error('Unreproducible symmetric source range');
    } else if (f.normalization === 'fahrenheit_to_celsius') {
      // Exact scale definition: °C=(°F-32)*5/9. Range endpoints convert
      // independently; no rounding, inferred thermometer location or BMS state.
      const original =
        f.original.presentation === 'source_value_reconstruction'
          ? (JSON.parse(f.original.value) as unknown)
          : Number(f.original.value);
      const c = (v: number) => ((v - 32) * 5) / 9;
      if (
        f.original.unit !== 'degF' ||
        f.normalized.unit !== 'degC' ||
        (typeof original === 'number'
          ? !Number.isFinite(original) || n !== c(original)
          : !original ||
            typeof original !== 'object' ||
            Object.keys(original).sort().join(',') !== 'max,min' ||
            !('min' in original) ||
            !('max' in original) ||
            typeof original.min !== 'number' ||
            typeof original.max !== 'number' ||
            !Number.isFinite(original.min) ||
            !Number.isFinite(original.max) ||
            typeof n !== 'object' ||
            !('min' in n) ||
            n.min !== c(original.min) ||
            n.max !== c(original.max))
      )
        throw Error('Unreproducible Fahrenheit conversion');
    } else if (f.normalization !== 'identity') {
      // Defined unit conversions, not empirical margins. KVdc retains this
      // publisher spelling; kilo is 1000 and a DC test is not a working rating.
      const conversions = {
        cm_to_mm: ['cm', 'mm', 10],
        kvdc_to_vdc: ['KVdc', 'Vdc', 1000],
        in_to_mm: ['in', 'mm', 25.4],
        lb_to_kg: ['lb', 'kg', 0.45359237],
        kwh_to_wh: ['kWh', 'Wh', 1000],
        ma_to_a: ['mA', 'A', 0.001],
        a_to_ma: ['A', 'mA', 1000],
        percent_to_fraction: ['%', 'fraction', 0.01],
        minutes_to_seconds: ['min', 's', 60],
        // Temperature intervals have identical magnitude in °C and K; this is
        // not conversion of an absolute temperature or inference of beta-Vmp.
        percent_per_celsius_to_percent_per_kelvin: ['%/degC', '%/K', 1],
      } as const;
      const [from, to, factor] = conversions[f.normalization];
      const original =
        d.version === 'source-grounded-draft.v2' &&
        f.original.presentation === 'source_value_reconstruction'
          ? (JSON.parse(f.original.value) as unknown)
          : Number(f.original.value);
      // v2 declares numeric reconstruction independently of publisher wording.
      // Convert only identical closed range/dimension shapes, endpoint by endpoint;
      // v1 retains its scalar-only contract. No source axis meaning is inferred.
      const matches =
        typeof original === 'number'
          ? Number.isFinite(original) && n === original * factor
          : original &&
            typeof original === 'object' &&
            typeof n === 'object' &&
            Object.keys(original).sort().join(',') === Object.keys(n).sort().join(',') &&
            Object.entries(original).every(
              ([key, value]) =>
                typeof value === 'number' &&
                Number.isFinite(value) &&
                (n as unknown as Record<string, number>)[key] === value * factor,
            );
      if (f.original.unit !== from || f.normalized.unit !== to || !matches)
        throw Error('Unreproducible normalization');
    } else if (
      f.normalization === 'identity' &&
      (f.original.unit !== f.normalized.unit ||
        (f.original.presentation === 'source_literal' &&
          (typeof n === 'number'
            ? Number(f.original.value) !== n
            : typeof n === 'string'
              ? f.original.value !== n
              : true)))
    )
      throw Error('Undeclared unit/value conversion');
    // Identity cannot reclassify literal electrical text (e.g. AC phase), nor
    // implicitly parse a boolean/object. Explicit range/conversion codecs and
    // labeled authored summaries retain their separate, reviewable meanings.
    if (
      f.normalization === 'identity' &&
      f.original.presentation === 'source_value_reconstruction'
    ) {
      const reconstructed: unknown = JSON.parse(f.original.value);
      if (!sameEngineeringValue(reconstructed, n))
        throw Error('Unreproducible reconstructed source value');
    }
  }
  const ports = d.ports ?? [];
  if (
    new Set(ports.map((p) => p.id)).size !== ports.length ||
    new Set(d.power_paths?.map((p) => p.id)).size !== (d.power_paths?.length ?? 0)
  )
    throw Error('Ambiguous authored interfaces');
  for (const port of ports) {
    if (
      !port.source_fact_ids.length ||
      port.source_fact_ids.some((id) => !d.facts.some((f) => f.id === id))
    )
      throw Error('Missing source port evidence');
    if (
      port.voltage_v !== undefined &&
      !port.source_fact_ids.some((id) =>
        d.facts.some(
          (f) =>
            f.id === id &&
            f.direction === port.direction &&
            f.electrical_domain === port.domain &&
            f.normalized.unit === 'V' &&
            !restrictedSourceFact(f) &&
            sameEngineeringValue(f.normalized.value, port.voltage_v) &&
            !f.unresolved_conditions.length &&
            !f.conditions.length,
        ),
      )
    )
      throw Error('Unproven source port voltage/direction');
  }
  for (const path of d.power_paths ?? []) {
    if (
      path.from_port === path.to_port ||
      !ports.some((p) => p.id === path.from_port && p.direction === 'input') ||
      !ports.some((p) => p.id === path.to_port && p.direction === 'output') ||
      !path.source_fact_ids.length ||
      path.source_fact_ids.some(
        (id) =>
          !d.facts.some(
            (f) =>
              f.id === id &&
              f.quantity === 'internal_power_direction' &&
              !restrictedSourceFact(f) &&
              !f.unresolved_conditions.length,
          ),
      )
    )
      throw Error('Unproven source power path');
  }
  return JSON.parse(JSON.stringify(d)) as SourceGroundedDraft;
}
