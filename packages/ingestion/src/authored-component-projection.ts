import {
  parseSourceGroundedDraft,
  sourceEvidenceOnly,
  heldSourceConflicts,
} from '@expedition/engineering-core/source-grounded-draft';
import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import {
  prepareFunctionalProduct,
  projectProtectionTopology,
  authoredProtectionPropertyId,
  qualifyEngineeringProperty,
} from '@expedition/engineering-core';
import type {
  EngineeringProfile,
  EngineeringValue,
} from '@expedition/engineering-core/engineering-profile';

export const AUTHORED_FUNCTIONAL_PROJECTION_VERSION = 'authored-functional-projection.v4';
/** Explicit new projection entry, not a replacement for historical imports.
 * Backend-owned functions/properties enter the ordinary canonical-shaped record;
 * source/proposal/product authority stays UNREVIEWED and no store is written. */
export function projectAuthoredFunctionalComponent(
  raw: unknown,
  preparation?: import('@expedition/engineering-core').FunctionalProductPreparation,
): ComponentLibraryRecord {
  const projected = projectAuthoredComponent(raw, 'independent-members');
  if (projected.engineering_profile?.source_specification?.product.role_proposal?.protection) {
    if (preparation) throw Error('Power conversion preparation is outside the protection role');
    return projected;
  }
  return prepareFunctionalProduct(projected, preparation);
}

/** A reviewable export only. Never calls candidate approval/canonical writers.
 * Logical keys map explicit manufacturer labels and source facts; physical wire
 * edges and current/power capacities are never inferred. An explicit protection
 * interpretation uses the core's bounded contact topology and remains unapproved. */
export function projectAuthoredComponent(
  raw: unknown,
  revision:
    'historical' | 'independent-battery-members' | 'independent-members' = 'independent-members',
): ComponentLibraryRecord {
  const d = parseSourceGroundedDraft(raw);
  const independent = revision === 'independent-members';
  const conflicts = independent ? heldSourceConflicts(d.facts) : new Map<string, string[]>();
  // The profile owns bare SHA-256 hex; capture/authoring references own a tagged
  // sha256: digest. Remove only the already-validated protocol tag, never rehash
  // or reinterpret the publisher bytes to make these independent codecs agree.
  const evidence = d.facts.map((f) => {
    const s = d.sources.find((s) => s.id === f.source_id)!;
    return {
      id: f.id,
      source_url: s.url,
      publisher: s.publisher,
      model: d.product.model,
      manufacturer_revision: d.product.hardware_revision,
      retrieved_at: s.retrieved_at,
      locator: f.locator,
      source_digest: s.content_digest.slice('sha256:'.length),
      statement: `Authored source value reconstruction: ${f.quantity} ${f.original.value} ${f.original.unit}`,
      conditions: [
        ...f.conditions.map((c) => `${c.key}: ${JSON.stringify(c.value)} ${c.unit}`),
        ...f.unresolved_conditions,
        ...(conflicts.get(f.id) ?? []).map((id) => 'Unresolved competing source assertion ' + id),
      ],
      origin: 'source_stated' as const,
      rights: 'metadata_and_limited_facts_only' as const,
    };
  });
  const converter = d.power_paths?.length && d.ports?.every((p) => p.domain === 'dc');
  // Canonical logical identifiers are lowercase; manufacturer labels stay in
  // source_specification and port notes. Map both endpoints together so this
  // presentation normalization cannot change the owned directional relationship.
  const portKey = (id: string) => id.toLowerCase();
  if (d.ports && new Set(d.ports.map((p) => portKey(p.id))).size !== d.ports.length)
    throw Error('Port normalization collision');
  const engineeringFacts = d.facts.filter((f) =>
    independent ? !sourceEvidenceOnly(f) : f.engineering_use !== 'source_support_only',
  );
  const one = (quantity: string, unit: string) => {
    const matches = engineeringFacts.filter(
      (f) => f.quantity === quantity && f.normalized.unit === unit,
    );
    return matches.length === 1 ? matches[0] : undefined;
  };
  const scalar = <U extends string>(quantity: string, unit: U): EngineeringValue<U> | undefined => {
    const f = one(quantity, unit);
    return f && typeof f.normalized.value === 'number'
      ? { value: f.normalized.value, unit, evidence_ids: [f.id] }
      : undefined;
  };
  const profile: EngineeringProfile = {
    schema_version: 'engineering-profile.v1',
    component_id: d.product.id,
    model: d.product.model,
    manufacturer_revision: d.product.hardware_revision,
    evidence,
    source_specification: d,
  };
  const projection = projectProtectionTopology(d);
  if (projection) {
    const role = d.product.role_proposal!;
    for (const entry of profile.evidence) {
      if (!role.source_fact_ids.includes(entry.id)) continue;
      entry.origin = 'engineering_interpretation';
      entry.statement = 'Engineering-role interpretation supported by the cited publication.';
    }
    profile.property_bindings = role.protection!.property_fact_ids.map((id) => ({
      fact_id: id,
      property_id: authoredProtectionPropertyId(
        d,
        d.facts.find((f) => f.id === id)!,
      )!,
    }));
    return {
      id: d.product.id,
      manufacturer: d.product.manufacturer,
      model: d.product.model,
      ...(d.product.manufacturer_part_number
        ? { part_number: d.product.manufacturer_part_number }
        : {}),
      product_role: role.product_role,
      category: role.category,
      verification_status: 'unverified',
      engineering_profile: profile,
      ...projection,
    };
  }
  // These are ordinary typed *proposals*, with original source units/qualifiers
  // retained in source_specification. No human_interpretation is synthesized;
  // historical adjudication consumers retain their existing authority checks.
  // No member of a PV reference is a proxy for the presence of the others.
  // Keep the exact source IDs on each value. Reference-point agreement,
  // string completeness and installed authority belong to their consumers.
  const voc = scalar('pv_voc', 'V');
  if (voc || independent) {
    const spectrum = one('reference_spectrum', 'text');
    const seriesFuse = independent ? one('series_fuse_max', 'A') : undefined;
    profile.pv = {
      voc_v: voc,
      vmp_v: scalar('pv_vmp', 'V'),
      isc_a: scalar('pv_isc', 'A'),
      imp_a: scalar('pv_imp', 'A'),
      pmax_w: scalar('pv_pmax', 'W'),
      reference_cell_c: scalar('reference_module_temperature', 'degC'),
      irradiance_w_m2: scalar('reference_irradiance', 'W/m2'),
      ...(spectrum && typeof spectrum.normalized.value === 'string'
        ? { spectrum: { value: spectrum.normalized.value, evidence_ids: [spectrum.id] } }
        : {}),
      max_system_v: scalar('max_system_voltage', 'V'),
      ...(seriesFuse &&
      seriesFuse.mode === 'all' &&
      !seriesFuse.conditions.length &&
      qualifyEngineeringProperty(seriesFuse, 'functional-v1').typed
        ? { max_series_fuse_a: scalar('series_fuse_max', 'A') }
        : {}),
    };
    const coefficients: NonNullable<NonNullable<EngineeringProfile['pv']>['coefficients']> = {};
    for (const [quantity, key] of [
      ['beta_voc', 'voc'],
      ['alpha_isc', 'isc'],
      ['gamma_pmax', 'pmax'],
    ] as const) {
      const f = one(quantity, '%/K');
      if (f && typeof f.normalized.value === 'number')
        coefficients[key] = { value: f.normalized.value, unit: 'percent/K', evidence_ids: [f.id] };
    }
    // %/K and percent/K are the same named unit; no magnitude conversion or
    // coefficient validity domain is inferred from the plotted I-V curves.
    if (!independent || Object.keys(coefficients).length) profile.pv.coefficients = coefficients;
    if (independent && !Object.values(profile.pv).some((value) => value !== undefined))
      delete profile.pv;
  }
  const expanded = revision !== 'historical';
  const charge = one('battery_cell_charge_range', 'degC');
  if (charge && typeof charge.normalized.value === 'object' && 'min' in charge.normalized.value) {
    const point = charge.conditions.find((c) => c.key === 'measurement_point')?.value;
    const heater = charge.conditions.find((c) => c.key === 'heater_state')?.value;
    profile.battery_operating = {
      version: 'battery-operating.v1',
      charge_range: {
        min_c: charge.normalized.value.min,
        max_c: charge.normalized.value.max,
        unit: 'degC',
        measurement_point:
          point === 'battery_cell' ? 'battery_cell' : point === 'ambient' ? 'ambient' : 'unknown',
        prerequisite: heater === 'after_heating' ? 'after_heating' : 'unknown',
        evidence_ids: [charge.id],
      },
    };
  }
  // Assembly permission is independent of the battery's charging temperature.
  // A count can disqualify an oversized bank while unresolved scope still
  // prevents granting permission to a bank within that count.
  for (const [quantity, key] of [
    ['series_count_max', 'series_permission'],
    ['parallel_count_max', 'parallel_permission'],
  ] as const) {
    const f = one(quantity, 'count');
    if (
      !f ||
      typeof f.normalized.value !== 'number' ||
      (expanded
        ? qualifyEngineeringProperty(f).representation_errors.length
        : !profile.battery_operating)
    )
      continue;
    const matching = f.conditions.find((c) => c.key === 'matched_bank');
    const matchedBank =
      ['text', 'boolean'].includes(matching?.unit ?? '') && typeof matching?.value === 'boolean'
        ? matching.value
        : null;
    const holds = expanded
      ? [
          ...f.unresolved_conditions,
          ...(f.disposition === 'evidence_ambiguity' ? ['Source disposition is ambiguous'] : []),
          ...(!['all', key === 'series_permission' ? 'series_bank' : 'parallel_bank'].includes(
            f.mode,
          )
            ? [`Source mode ${f.mode}`]
            : []),
          ...f.conditions
            .filter((c) => !(c === matching && matchedBank !== null))
            .map((c) => `${c.key}: ${JSON.stringify(c.value)} ${c.unit}`),
        ]
      : f.unresolved_conditions;
    profile.battery_operating ??= { version: 'battery-operating.v1' };
    profile.battery_operating[key] = {
      max_count: f.normalized.value,
      requires_matched_bank: expanded ? matchedBank : matching?.value === true ? true : null,
      evidence_ids: [f.id],
      ...(holds.length ? { unmodeled_conditions: holds } : {}),
    };
  }
  const shunt = scalar('reference_shunt_current', 'A');
  const drop = scalar('reference_shunt_drop', 'mV');
  // The A/mV transfer is a pair. Neither member is a prerequisite for
  // preserving a separately printed accuracy statement. Its denominator
  // and domain remain unknown, and any required shunt stays a condition.
  if ((shunt && drop) || independent) {
    profile.instrumentation = {
      version: 'instrumentation.v1',
      ...(shunt && drop
        ? {
            shunt: {
              nominal_current_a: shunt.value,
              nominal_drop_mv: drop.value,
              electrical_domain: 'unknown' as const,
              evidence_ids: [...shunt.evidence_ids, ...drop.evidence_ids],
            },
          }
        : {}),
      accuracy: [],
    };
    for (const [quantity, key] of [
      ['current_accuracy_percent', 'current'],
      ['voltage_accuracy_percent', 'voltage'],
    ] as const) {
      const f = one(quantity, '%');
      if (f && typeof f.normalized.value === 'number') {
        const amps = f.conditions.find((c) => c.key === 'shunt_nominal_a' && c.unit === 'A')?.value;
        const mv = f.conditions.find((c) => c.key === 'shunt_nominal_mv' && c.unit === 'mV')?.value;
        profile.instrumentation.accuracy!.push({
          quantity: key,
          electrical_domain: 'unknown',
          percent: f.normalized.value,
          basis: 'unknown',
          ...(typeof amps === 'number' ? { required_shunt_a: amps } : {}),
          ...(typeof mv === 'number' ? { required_shunt_drop_mv: mv } : {}),
          evidence_ids: [f.id],
        });
      }
    }
    if (!profile.instrumentation.shunt && !profile.instrumentation.accuracy!.length)
      delete profile.instrumentation;
  }
  const phase = one('ac_phase', 'text');
  const acNominal = scalar('output_voltage_nominal', 'V');
  // Phase has its own source. Voltage alone is not evidence of phase or
  // of the measured conductor relationship (line-neutral vs line-line).
  const directPhase =
    phase?.electrical_domain === 'ac' &&
    phase.direction === 'output' &&
    ['inversion', 'inverting'].includes(phase.mode) &&
    !phase.conditions.length &&
    qualifyEngineeringProperty(phase, 'functional-v1').typed;
  const nominalSource = one('output_voltage_nominal', 'V');
  const phaseVoltage =
    independent &&
    (nominalSource?.electrical_domain !== 'ac' ||
      nominalSource.direction !== 'output' ||
      nominalSource.mode !== phase?.mode ||
      nominalSource.source_id !== phase?.source_id ||
      nominalSource.conditions.length ||
      !qualifyEngineeringProperty(nominalSource, 'functional-v1').typed)
      ? undefined
      : acNominal;
  if (phase?.normalized.value === 'single_phase' && (independent ? directPhase : !!acNominal))
    profile.ac_modes = [
      {
        id: 'source.inverting',
        kind: 'inversion',
        relationship: 'single_phase',
        ...(phaseVoltage ? { line_neutral_v: phaseVoltage } : {}),
        evidence_ids: [phase.id, ...(phaseVoltage?.evidence_ids ?? [])],
      },
    ];
  const body = engineeringFacts.find(
    (f) =>
      f.quantity === 'body_size' &&
      f.basis === 'body' &&
      !f.unresolved_conditions.length &&
      f.normalized.unit === 'mm' &&
      typeof f.normalized.value === 'object' &&
      'x' in f.normalized.value,
  )?.normalized.value;
  const mass = expanded ? one('mass', 'kg') : undefined;
  const bodyMass =
    mass?.basis === 'body' &&
    mass.mode === 'all' &&
    mass.disposition !== 'evidence_ambiguity' &&
    mass.conditions.length === 0 &&
    mass.unresolved_conditions.length === 0 &&
    typeof mass.normalized.value === 'number' &&
    mass.normalized.value > 0
      ? mass.normalized.value
      : undefined;
  const chemistry =
    expanded && d.product.role_proposal?.product_role === 'battery'
      ? one('chemistry', 'text')
      : undefined;
  const chemistryValue = chemistry?.normalized.value;
  const batteryChemistry =
    chemistry?.mode === 'all' &&
    chemistry.conditions.length === 0 &&
    qualifyEngineeringProperty(chemistry).typed &&
    (chemistryValue === 'lifepo4' ||
      chemistryValue === 'agm' ||
      chemistryValue === 'gel' ||
      chemistryValue === 'flooded_lead_acid' ||
      chemistryValue === 'other')
      ? chemistryValue
      : undefined;
  // Charge guidance can populate the canonical recommendation when its scope
  // is unambiguous. A range, a conditional current, or a hard/BMS limit cannot
  // be represented by this scalar, so those stay on the source contract.
  const recommendation =
    expanded && d.product.role_proposal?.product_role === 'battery'
      ? one('recommended_charge_current', 'A')
      : undefined;
  const recommendedCharge =
    recommendation?.direction === 'input' &&
    recommendation.electrical_domain === 'dc' &&
    ['all', 'charge'].includes(recommendation.mode) &&
    recommendation.conditions.length === 0 &&
    qualifyEngineeringProperty(recommendation).typed &&
    typeof recommendation.normalized.value === 'number' &&
    recommendation.normalized.value > 0
      ? recommendation.normalized.value
      : undefined;
  return {
    id: d.product.id,
    manufacturer: d.product.manufacturer,
    model: d.product.model,
    part_number: d.product.manufacturer_part_number,
    manufacturer_revision: d.product.hardware_revision,
    // An explicit author proposal remains in source_specification with its
    // source-fact IDs. This changes review presentation, never approval/status.
    category: d.product.role_proposal?.category ?? 'source_grounded_draft',
    ...(d.product.role_proposal ? { product_role: d.product.role_proposal.product_role } : {}),
    verification_status: 'unverified',
    source_type: 'manufacturer',
    source_refs: d.sources.map((s) => ({
      id: s.id,
      url: s.url,
      date_checked: s.retrieved_at,
      document_revision: s.document_revision,
      source_digest: s.content_digest,
      rights: s.rights,
      authoring_authority: d.authority,
    })),
    ...(body && typeof body === 'object' && 'x' in body ? { dimensions_mm: body } : {}),
    ...(bodyMass !== undefined ? { weight_kg: bodyMass } : {}),
    ...(batteryChemistry !== undefined || recommendedCharge !== undefined
      ? {
          battery: {
            ...(batteryChemistry !== undefined ? { chemistry: batteryChemistry } : {}),
            ...(recommendedCharge !== undefined
              ? { charge_current: { recommended_a: recommendedCharge } }
              : {}),
          },
        }
      : {}),
    ...(converter
      ? {
          product_role: 'dc_dc_converter' as const,
          capabilities: d.power_paths!.map((p) => ({
            id: p.id,
            type: 'dc_to_dc_conversion' as const,
            port_ids: [portKey(p.from_port), portKey(p.to_port)],
          })),
          ports: d.ports!.map((p) => ({
            id: portKey(p.id),
            domain: p.domain,
            direction: p.direction,
            voltage_v: p.voltage_v,
            notes: `Unreviewed logical grouping for source label ${p.label}; see ${p.source_fact_ids.join(', ')}`,
          })),
          power_paths: d.power_paths!.map((p) => ({
            id: p.id,
            capability_id: p.id,
            from_port: portKey(p.from_port),
            to_port: portKey(p.to_port),
          })),
        }
      : {}),
    engineering_profile: JSON.parse(JSON.stringify(profile)) as EngineeringProfile,
  };
}
