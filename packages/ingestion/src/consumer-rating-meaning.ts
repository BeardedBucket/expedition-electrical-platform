import { loadOperatingPoint, monitorVariant, SUPPLY_SCHEDULE } from './printed-supply.js';
import type { SourceGroundedFact as Fact } from '@expedition/engineering-core/source-grounded-draft';
import type { EngineeringRatingMeaning } from './engineering-rating-meaning.js';
import type { QualifiedFactArtifact } from './production-contracts.js';
import {
  SEMANTIC_RULE_INTERPRETER,
  PRESENTATION_SEMANTIC_INTERPRETER,
  type SemanticAssertion,
} from './semantic-rules.js';
import { PDF_RATING_SCHEDULE } from './pdf-layout-qualification.js';
import { DETAILED_RATING_ROW, OWNED_TABLE_MEASUREMENT } from './model-column-qualification.js';
import {
  contactScheduleLabel,
  DETAILED_RATING_INTERPRETER,
  ENGINEERING_RATING_INTERPRETER,
} from './publication-ratings.js';
import { declaredStc } from './pdf-note-ownership.js';
import {
  PDF_PV_SCOPE,
  SHARED_PANEL_REVIEW,
  nameplateQuantity,
  sharedModuleReference,
} from './pdf-module-schedule.js';
import { COMMON_CELL_REVIEW } from './pdf-common-ratings.js';
import { STRUCTURED_RATING, panelIscNote, voltageOwner } from './structured-rating.js';

export const scopeQuestions = {
  dc_supply:
    'Does this exact variant use the stated DC supply interval? Confirm only the supply input. Do not infer a monitoring path, auxiliary terminals or loaded power.',
  cycle_voltage:
    'Does the printed monobloc class and temperature apply to this constant-voltage cycle point? No float setting is inferred.',
  cycle_divisor:
    'Initial charge current must be strictly below C divided by the printed hours. Which manufacturer-defined charging capacity supplies C? Nominal discharge Ah is not sufficient.',
  starter_logic:
    'Does this family instruction apply to the exact order code, selected alternator and ignition requirement? Check sustained start and stop separately. A sensed voltage cannot prove charging.',
  program_alternative:
    'Does this jumper position select the stated program on this exact controller? Keep equalization and chemistry restrictions. No fitted state, default selection or battery compatibility follows.',

  aggregate_output:
    'Does the total cover the simultaneous output of this exact distribution unit? Confirm only the aggregate ceiling. Outlet and protection ratings are separate.',
  temperature_voc:
    'Does this model share the indicated PV open-circuit ceiling at this precise ambient condition? Keep the low-temperature alternative separate.',
  restricted_charge_plate:
    'Does the stated maximum apply to the charging nameplate? The thermal endpoints conflict. Retain the restrictions and withhold operational capacity and derating.',
  schedule_observation:
    'Retain the printed schedule and its conditions for comparison only. Operational use requires a separately supported duty, measurement basis and applicable interface.',
  converter_plate:
    'Confirm the printed DC output marking for this column. Which loaded duty, input voltage, orientation, temperature and altitude does the derating graph support? Keep continuous use withheld.',
  switch_voltage:
    'Does this maximum apply to the single DC contact for this exact switch? Check the following text for restrictions. No carry, breaking or installation rating follows.',
  contact_plate:
    'Confirm only the single-circuit DC contact marking. The cable basis, contact stack, thermal conditions and operating configuration require separate evidence.',
  converter_window:
    'Confirm the DC input interval and check the cited note against the original curves. The printed interval alone cannot establish an applicable loaded point.',
  converter_adjustment:
    'Confirm the adjustable interval for this model. A setting or an ability to deliver rated power throughout the interval is a separate question.',
  monitor_variant:
    'Confirm the DC supply range for the named monitor voltage variant. Require that variant separately from the working voltage. This does not identify a sensing circuit or shunt.',
  load_operating_point:
    'Does this printed input draw apply at the named speed and DC voltage? Compare only that operating point against a project budget. It cannot supply a maximum or continuous rating.',
  nominal_battery_voltage:
    'Does this nameplate voltage belong to the named battery? Confirm the declared DC nominal point only. It does not define the bus range or the voltage of a cell.',
  unbound_interval:
    'Which circuit, direction and side own this operating interval? Retain the device statement without assigning it to any port.',
  sided_draw:
    'Which operating mode and duty define this input current? Retain the printed value without treating it as a limit or continuous demand.',
  temperature_observation:
    'Keep this printed interval as reference only. It does not grant operating, battery cell or full-load permission.',
  nominal_capacity_observation:
    'Does the battery declaration own this nominal Ah value at the printed conditions? Keep this as a reference. A discharge limit, usable capacity and a complete test protocol require separate statements.',
  input_voltage_observation:
    'Does the stated maximum belong to this controller input? Keep it as an observation until the manufacturer distinguishes operating voltage from open-circuit voltage and specifies the applicable conditions.',
  charger_voltage:
    'Is this the operating range on the named DC charger side for the printed order code? Confirm the exact variant. No output setting or loaded rating is implied.',
  pv_input_voltage:
    'Does this range describe the operating DC input to the named solar controller? Confirm only that range. Startup, tracking and cold open-circuit limits remain independent.',
  panel_isc:
    'Does the panel short-circuit limit apply to the complete array at this controller input? Keep voltage, power, tracker sharing and unlimited-source draw independent.',
  protection_marking:
    'Does this exact device option carry the printed nominal marking? A separate protection role review must establish contacts, domain and application.',
  nominal_dc_side:
    'Does the separate DC input or output column identify this model and named side? Confirm the nominal class only. Do not infer a terminal, operating range or rated current.',
  controller_battery:
    'Does the rated charging limit apply to this controller’s DC battery output under the published system voltage class? Check terminal ownership and derating separately.',
  controller_load:
    'Is this the independently identified controller load output, with the stated rated discharge limit?',
  inverter_input: 'Does the printed DC input serve the exact inverter in this mode?',
  inverter_output:
    'Does this power rating describe delivered AC watts at the stated ambient temperature for this inverter and duty?',
  pv_reference:
    'Does the selected PV module own this generating measurement at exactly the printed irradiance, cell temperature and spectrum?',
  pv_nameplate:
    'Confirm the named module point as supporting evidence only. Which publication supplies the missing irradiance, cell temperature and spectrum?',
  pv_shared_reference:
    'Does the cover model share this schedule, including the exact printed spectrum and cell conditions? Confirm the generating measurement only for this edition.',
  pv_toleranced_power:
    'Does this shared model own the stated Pmax and output tolerance? Retain both as supporting evidence only. A nominal wattage cannot replace a worst-case bound.',
  shared_charging_current:
    'Does this centered current cell apply to the selected model and its DC charging output? The rated current does not establish continuous duty.',
  distribution_supply:
    'Does the positive DC supply ceiling belong to the distribution input? It establishes only an upper limit.',
  full_load_ambient:
    'Does the full-load interval refer to ambient at this product? The reduced-load point does not define a curve.',
  contact_carry:
    'Does this continuous current apply to the installed DC load contact in the declared direction? It cannot establish interruption or live switching.',
  body_mass:
    'Is the printed weight for the device body alone, excluding packaging and installation materials?',
} as const;
export type ConsumerMeaning = Omit<
  EngineeringRatingMeaning,
  'unit' | 'direction' | 'domain' | 'mode' | 'basis' | 'review' | 'value'
> & {
  value: EngineeringRatingMeaning['value'] | string;
  unit: string;
  direction?: Fact['direction'];
  domain?: Fact['electrical_domain'];
  mode: string;
  basis: Fact['basis'];
  review?: NonNullable<EngineeringRatingMeaning['review']> | keyof typeof scopeQuestions;
  // Source measurements and nameplate metadata can be admitted independently,
  // without being used as operational bounds by the engineering core.
  use?: 'reference' | 'physical' | 'rating';
  // Retain the table notes even when the only comparison is a voltage
  // window. A window does not resolve the conditions of loaded output.
  publication_notes?: string[];
};

// Interpret already normalized observations only. The caller replays the
// exact semantic assertion, verifies its source digest and checks authority.
// In particular a rated output and a cable-conditioned contact are not
// unconditional continuous limits.
export function serviceRating(
  f: QualifiedFactArtifact,
  a: SemanticAssertion,
): ConsumerMeaning | undefined {
  const q = a.qualifiers,
    label = f.metadata.source_label?.trim() ?? '',
    v = a.normalized_value;
  if (
    a.review_required_reasons.length ||
    f.human_source ||
    f.metadata.applicability.kind === 'unresolved' ||
    (typeof v === 'number' && f.metadata.alternative_interpretations?.length) ||
    f.metadata.duration ||
    f.metadata.temperature_context
  )
    return;
  const publication_notes = [
    ...new Set(
      [
        ...(q.source_conditions ?? []),
        ...(f.metadata.conditions ?? []),
        ...(f.metadata.alternative_interpretations ?? []),
      ].filter(Boolean),
    ),
  ];
  if (q.duration !== undefined) {
    const schedule = contactScheduleLabel(label);
    // Preserve the printed point and the cable restriction as source
    // support. Neither recovery time nor load-breaking duty follows.
    if (
      a.target !== 'switch.contact_current_a' ||
      a.normalized_unit !== 'A' ||
      q.electrical_domain !== 'dc' ||
      q.rating_basis !== undefined ||
      !schedule?.duration_s ||
      schedule.duration_s <= 0 ||
      !Number.isFinite(schedule.duration_s) ||
      q.duration !== schedule.duration_s + ' s' ||
      typeof v !== 'number' ||
      !Number.isFinite(v) ||
      v <= 0
    )
      return;
    return {
      target: a.target,
      value: v,
      unit: 'A',
      domain: 'dc',
      mode: 'all',
      quantity: 'timed_contact_current',
      direction: 'bidirectional',
      basis: 'rated',
      conditions: conditions(
        ['duty', schedule.duty, 'text'],
        ['duration', schedule.duration_s, 's'],
      ),
      review: 'contact_plate',
      use: 'reference',
      publication_notes,
    };
  }
  const dc = {
    target: a.target,
    domain: 'dc' as const,
    conditions: [],
    ...(publication_notes.length ? { publication_notes } : {}),
  };
  if (typeof v === 'number' && v > 0) {
    if (
      q.product_role === 'battery' &&
      q.rating_basis === 'nominal' &&
      a.normalized_unit === 'Ah' &&
      a.target === 'battery.nominal_capacity_ah' &&
      /^nominal capacity$/i.test(label)
    )
      return {
        ...dc,
        value: v,
        unit: 'Ah',
        mode: 'all',
        quantity: 'capacity',
        basis: 'nominal',
        direction: 'none',
      };
    if (
      q.product_role === 'battery' &&
      q.rating_basis === 'nominal' &&
      a.normalized_unit === 'V' &&
      a.target === 'electrical.nominal_voltage_v' &&
      /^nominal voltage$/i.test(label)
    )
      return {
        ...dc,
        value: v,
        unit: 'V',
        mode: 'all',
        quantity: 'nominal_voltage',
        basis: 'nominal',
        direction: 'bidirectional',
      };
    if (
      a.target === 'electrical.discharge_current_a' &&
      a.normalized_unit === 'A' &&
      /^max(?:imum)? continuous discharge (?:amps|current)$/i.test(label) &&
      /^\s*\d+(?:\.\d+)?\s*A\s*$/i.test(String(f.metadata.raw_value)) &&
      q.source_conditions?.length === 1 &&
      q.source_conditions[0] === 'Continuous discharge' &&
      !q.duration
    )
      return {
        ...dc,
        value: v,
        unit: 'A',
        mode: 'discharge',
        quantity: 'discharge_current',
        basis: 'continuous',
        direction: 'output',
        review: 'battery_discharge_terminal',
      };
    if (q.electrical_domain !== 'dc') return;
    if (
      a.target === 'switch.contact_current_a' &&
      a.normalized_unit === 'A' &&
      q.rating_basis === 'continuous' &&
      !q.duration &&
      /^continuous rating:?$/i.test(label)
    )
      return {
        ...dc,
        value: v,
        unit: 'A',
        mode: 'all',
        quantity: 'contact_current',
        basis: 'continuous',
        direction: 'bidirectional',
        review: 'contact_plate',
        use: 'reference',
      };
    if (q.direction !== 'output') return;
    if (
      a.target === 'electrical.output_voltage_v' &&
      a.normalized_unit === 'V' &&
      /^dc voltage$/i.test(label)
    )
      return {
        ...dc,
        value: v,
        unit: 'V',
        mode: 'dc_conversion',
        quantity: 'output_voltage_nominal',
        basis: 'nominal',
        direction: 'output',
      };
    if (
      q.rating_basis === 'rated' &&
      ((a.target === 'electrical.output_power_w' &&
        a.normalized_unit === 'W' &&
        /^rated power$/i.test(label)) ||
        (a.target === 'electrical.output_current_a' &&
          a.normalized_unit === 'A' &&
          /^rated current$/i.test(label)))
    )
      return {
        ...dc,
        value: v,
        unit: a.normalized_unit!,
        mode: 'dc_conversion',
        quantity: a.normalized_unit === 'A' ? 'output_current' : 'output_power',
        basis: 'rated',
        direction: 'output',
        review: 'converter_plate',
        use: 'reference',
      };
  }
  if (
    v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    'min' in v &&
    'max' in v &&
    typeof v.min === 'number' &&
    typeof v.max === 'number' &&
    v.min > 0 &&
    v.min < v.max &&
    a.normalized_unit === 'V'
  ) {
    const value = { min: v.min, max: v.max };
    if (
      a.target === 'electrical.input_voltage_v' &&
      q.direction === 'input' &&
      q.electrical_domain === 'dc' &&
      /^voltage range(?:\s+note[. ]*\d+)?$/i.test(label)
    )
      return {
        ...dc,
        value,
        unit: 'V',
        mode: 'dc_conversion',
        quantity: 'input_voltage_range',
        basis: 'operating',
        direction: 'input',
        ...(f.metadata.alternative_interpretations?.length
          ? { review: 'converter_window' as const, use: 'reference' as const }
          : {}),
      };
    if (
      a.target === 'electrical.output_voltage_v' &&
      q.direction === 'output' &&
      /^voltage adj\.? range$/i.test(label)
    )
      return {
        ...dc,
        value,
        unit: 'V',
        mode: 'dc_conversion',
        quantity: 'output_voltage_range',
        basis: 'operating',
        direction: 'output',
        review: 'converter_adjustment',
        use: 'reference',
      };
  }
}

const conditions = (...rows: [string, number | string, string][]): Fact['conditions'] =>
  rows.map(([key, value, unit]) => ({ key, value, unit }));
// Both independent and conventional readers must first establish the
// printed quantity, DC function and basis. Share the meaning of a nominal
// battery class without making it an observed terminal voltage.
export function controllerRating(
  quantity: 'charge_power_limit' | 'rated_charge_current' | 'rated_discharge_current',
  value: number,
  voltage?: number,
): ConsumerMeaning | undefined {
  const power = quantity === 'charge_power_limit',
    load = quantity === 'rated_discharge_current';
  if (
    !(value > 0) ||
    !Number.isFinite(value) ||
    (power ? !(voltage && voltage > 0 && Number.isFinite(voltage)) : voltage !== undefined)
  )
    return;
  return {
    target: power
      ? 'electrical.rated_power_w'
      : load
        ? 'electrical.discharge_current_a'
        : 'electrical.charge_current_a',
    quantity,
    value,
    unit: power ? 'W' : 'A',
    mode: load ? 'load_output' : 'charging',
    basis: 'rated',
    direction: 'output',
    domain: 'dc',
    conditions: power ? conditions(['battery_voltage_v', voltage!, 'V']) : [],
    review: load ? 'controller_load' : 'controller_battery',
  };
}
function testProtocol(fact: QualifiedFactArtifact, value: number) {
  const raw = String(fact.metadata.raw_value);
  const rate = /^(\d+(?:\.\d+)?)\s*Ah\s*(?:@|at)\s*(\d+(?:\.\d+)?)\s*[- ]?(?:h|hrs?|hours?)$/i.exec(
    raw,
  );
  if (!rate || Number(rate[1]) !== value || !(Number(rate[2]) > 0)) return;
  // Only the body of the lettered capacity note already linked by qualification
  // may supply these predicates. A voltage, ambient elsewhere or a nearby test
  // column cannot complete a partial protocol.
  const notes =
    fact.evidence
      ?.filter((e) => e.role === 'qualifier' && e.text && e.locator?.path)
      .map((e) => e.text!) ?? [];
  const start = notes.findIndex((s) => /^The amount of amp-hours/i.test(s));
  if (
    start < 1 ||
    !/^[A-Z]\.$/.test(notes[start - 1]!) ||
    notes.filter((s) => /^[A-Z]\.$/.test(s)).length !== 1
  )
    return;
  const note =
    /^The amount of amp-hours \(Ah\) a battery can deliver when discharged at a constant rate at ([+-]?\d+(?:\.\d+)?)\s*°F\s*\(([+-]?\d+(?:\.\d+)?)\s*°C\) and maintain a voltage above (\d+(?:\.\d+)?)\s*V\/cell\.\s+Capacities are based on peak performance\.$/i.exec(
      notes.slice(start).join(' '),
    );
  if (!note) return;
  const [, f, c, cutoff] = note;
  // Respect the publisher's printed precision in the dual-unit definition.
  const resolution = (n: string) => 10 ** -(n.split('.')[1]?.length ?? 0);
  if (
    !(Number(cutoff) > 0) ||
    Number(c) < -273.15 ||
    !note.slice(1).every((n) => Number.isFinite(Number(n))) ||
    Math.abs(((Number(f) - 32) * 5) / 9 - Number(c)) >
      (resolution(c!) + (resolution(f!) * 5) / 9) / 2
  )
    return;
  return conditions(
    ['capacity_test_hours', Number(rate[2]), 'h'],
    ['capacity_test_temperature_c', Number(c), 'degC'],
    ['capacity_test_voltage_above_v_per_cell', Number(cutoff), 'V/cell'],
    ['capacity_test_method', 'constant_rate', 'text'],
    ['capacity_test_performance', 'peak', 'text'],
  );
}

// The schedule qualifier owns the note linkage. Both printed units
// must describe the same measurement before it enters a scoped preview.
function ambientTemperatures(notes: readonly string[]) {
  const points = notes.flatMap((n) => {
    const m =
      /^(?:\d+\.\s*)?All specifications given above are at ambient temperature of ([+-]?\d+(?:\.\d+)?)\s*°\s*C\s*\/\s*([+-]?\d+(?:\.\d+)?)\s*°\s*F\.$/i.exec(
        n,
      );
    return m && (Number(m[1]) * 9) / 5 + 32 === Number(m[2]) ? [Number(m[1])] : [];
  });
  return points;
}

/** A closed bridge from a replayed assertion to the existing property vocabulary.
 * Even identically dimensioned targets need different directions and usage.
 * New labels require a specific consumer and a condition-preserving proof. */
export function consumerRatingMeaning(
  fact: QualifiedFactArtifact,
  a: SemanticAssertion,
  dcSide?: { direction: string },
  scopedReview = false,
): ConsumerMeaning | undefined {
  // In this contract the bridge deliberately keeps Isc out of its common
  // output-current field. A separately replayed exact module cell may instead
  // be proposed to the PV consumer. No other guard or alternative is waived.
  // Replayed schedule assertions already own the exact cells and notes.
  // Keep each interpretation opt-in and narrower than its generic target.
  // Nothing here settles conflicting applicability or promotes the bridge.
  if (
    scopedReview &&
    !fact.human_source &&
    fact.qualifier_version === PDF_RATING_SCHEDULE &&
    fact.qualification_state === 'structurally_supported' &&
    ['exact_product', 'exact_mpn_or_sku'].includes(fact.metadata.applicability.kind) &&
    fact.metadata.applicability.value === fact.metadata.raw_identifier &&
    a.rule.interpreter === DETAILED_RATING_INTERPRETER &&
    a.review_required_reasons.length === 1 &&
    typeof a.normalized_value === 'number' &&
    Number.isFinite(a.normalized_value) &&
    a.normalized_value > 0
  ) {
    const label = fact.metadata.source_label?.trim() ?? '';
    const q = a.qualifiers,
      notes = q.source_conditions ?? [];
    const conflicts = fact.metadata.alternative_interpretations ?? [];
    const base = { target: a.target, value: a.normalized_value, domain: 'dc' as const };
    if (
      notes[0] === label &&
      !conflicts.length &&
      q.rating_basis === 'maximum' &&
      a.target === 'electrical.output_current_a' &&
      a.normalized_unit === 'A' &&
      /^maximum total current$/i.test(label) &&
      notes.length === 2 &&
      /^specifications:?$/i.test(notes[1]!)
    )
      return {
        ...base,
        quantity: 'maximum_total_current',
        unit: 'A',
        mode: 'all',
        basis: 'absolute',
        direction: 'output',
        conditions: [],
        review: 'aggregate_output',
      };
    if (
      !conflicts.length &&
      q.rating_basis === 'rated_maximum' &&
      q.direction === 'output' &&
      a.target === 'electrical.charge_current_a' &&
      a.normalized_unit === 'A' &&
      /^max(?:imum)?\.? rated charg(?:e|ing) current$/i.test(label) &&
      notes[0] === label &&
      fact.evidence?.some((e) => e.note === STRUCTURED_RATING) &&
      notes.some((n) => /^operating temperature$/i.test(n)) &&
      notes.some((n) => /°F.*°C/i.test(n))
    )
      return {
        ...base,
        quantity: 'rated_charge_current',
        unit: 'A',
        mode: 'charging',
        basis: 'rated',
        direction: 'output',
        conditions: [],
        review: 'restricted_charge_plate',
      };
    if (
      notes[0] === label &&
      q.rating_basis === 'maximum' &&
      q.direction === 'input' &&
      a.target === 'electrical.input_voltage_v' &&
      a.normalized_unit === 'V' &&
      /^max(?:imum)?\.? pv open circuit voltage$/i.test(label) &&
      /^electrical parameters$/i.test(notes[1] ?? '') &&
      conflicts.length === 1 &&
      conflicts[0] === a.review_required_reasons[0] &&
      /^\S$/u.test(notes[2] ?? '')
    ) {
      const condition = notes.slice(3).join(' ').normalize('NFKC');
      const at = /^at\s+([-+−]?\d+(?:\.\d+)?)\s*°\s*C\s+(?:environment|ambient) temperature$/i.exec(
        condition,
      );
      const minimum = /^at minimum operating (?:environment|ambient) temperature$/i.test(condition);
      if (at || minimum)
        return {
          ...base,
          quantity: 'max_input_voc',
          unit: 'V',
          mode: 'charging',
          basis: 'absolute',
          direction: 'input',
          review: 'temperature_voc',
          conditions: at
            ? conditions(['ambient_temperature_c', Number(at[1]!.replace('−', '-')), 'degC'])
            : conditions(['temperature_basis', 'minimum_operating_environment', 'text']),
        };
    }
  }
  const moduleCurrent =
    scopedReview &&
    !fact.human_source &&
    fact.qualification_state === 'structurally_supported' &&
    !fact.metadata.alternative_interpretations?.length &&
    a.rule.interpreter === DETAILED_RATING_INTERPRETER &&
    a.review_required_reasons.length === 1 &&
    a.target === 'electrical.output_current_a' &&
    a.normalized_unit === 'A' &&
    typeof a.normalized_value === 'number' &&
    a.normalized_value > 0 &&
    Number.isFinite(a.normalized_value) &&
    a.qualifiers.direction === 'output' &&
    nameplateQuantity(fact.metadata.source_label?.trim().replace(/:$/, '') ?? '') === 'isc';
  if (
    scopedReview &&
    !fact.human_source &&
    fact.qualification_state === 'structurally_supported' &&
    !fact.metadata.alternative_interpretations?.length &&
    fact.qualifier_version === DETAILED_RATING_ROW
  ) {
    const label = fact.metadata.source_label?.trim() ?? '';
    const notes = a.qualifiers.source_conditions ?? [];
    if (
      a.rule.interpreter === ENGINEERING_RATING_INTERPRETER &&
      a.target === 'electrical.nominal_voltage_v' &&
      a.qualifiers.rating_basis === 'nominal' &&
      typeof a.normalized_value === 'number' &&
      a.normalized_unit === 'V' &&
      !a.review_required_reasons.length &&
      /^nominal voltage$/i.test(label) &&
      notes.every(
        (n) =>
          n === label ||
          n === fact.metadata.raw_value ||
          /^(?:performance |electrical |battery )?specifications$/i.test(n),
      )
    )
      return {
        target: a.target,
        quantity: 'nominal_voltage',
        value: a.normalized_value,
        unit: 'V',
        mode: 'all',
        basis: 'nominal',
        direction: 'none',
        domain: 'dc',
        conditions: [],
        review: 'nominal_battery_voltage',
      };
    // The labelled side and range are useful source evidence even where an
    // operating predicate would require an invented direction or duty.
    if (
      a.rule.interpreter === DETAILED_RATING_INTERPRETER &&
      a.review_required_reasons.length === 1
    ) {
      const v = a.normalized_value;
      if (
        a.target === 'electrical.input_current_a' &&
        /^amps in$/i.test(label) &&
        a.qualifiers.direction === 'input' &&
        typeof v === 'number' &&
        v > 0 &&
        a.normalized_unit === 'A' &&
        !a.qualifiers.rating_basis
      )
        return {
          target: a.target,
          quantity: 'input_current',
          value: v,
          unit: 'A',
          mode: 'unknown',
          basis: 'descriptive',
          direction: 'input',
          domain: 'unknown',
          conditions: [],
          review: 'sided_draw',
          use: 'reference',
        };
      if (
        a.target === 'electrical.input_voltage_v' &&
        /^operating voltage range$/i.test(label) &&
        !a.qualifiers.direction &&
        v &&
        typeof v === 'object' &&
        !Array.isArray(v) &&
        typeof v.min === 'number' &&
        typeof v.max === 'number' &&
        v.max > v.min &&
        a.normalized_unit === 'V'
      )
        return {
          target: a.target,
          quantity: 'operating_voltage_range',
          value: { min: v.min, max: v.max },
          unit: 'V',
          mode: 'unknown',
          basis: 'operating',
          direction: 'unknown',
          domain: 'unknown',
          conditions: [],
          review: 'unbound_interval',
          use: 'reference',
        };
    }
  }
  // A normalized statement can have a review route even if no operating
  // predicate owns it. Preserve every printed qualifier, including test
  // endpoints. These reference rows are withheld from engineering on bind.
  if (
    !fact.human_source &&
    fact.qualification_state === 'structurally_supported' &&
    !fact.metadata.alternative_interpretations?.length &&
    typeof a.normalized_value === 'number' &&
    Number.isFinite(a.normalized_value) &&
    a.normalized_value > 0
  ) {
    const extra = (a.qualifiers.source_conditions ?? []).map((value, n) => ({
      key: 'printed_condition_' + (n + 1),
      value,
      unit: 'text',
    }));
    if (
      (a.rule.interpreter === PRESENTATION_SEMANTIC_INTERPRETER ||
        a.rule.interpreter === SEMANTIC_RULE_INTERPRETER) &&
      a.target === 'battery.nominal_capacity_ah' &&
      a.normalized_unit === 'Ah' &&
      a.qualifiers.rating_basis === 'nominal' &&
      a.review_required_reasons.length === 1 &&
      a.review_required_reasons[0] === 'product_role_required'
    )
      return {
        quantity: 'capacity',
        unit: 'Ah',
        target: a.target,
        value: a.normalized_value,
        basis: 'nominal',
        mode: 'all',
        direction: 'none',
        domain: 'none',
        conditions: extra,
        review: 'nominal_capacity_observation',
        use: 'reference',
      };
    if (
      a.rule.interpreter === DETAILED_RATING_INTERPRETER &&
      a.target === 'electrical.input_voltage_v' &&
      a.normalized_unit === 'V' &&
      a.qualifiers.rating_basis === 'maximum' &&
      a.qualifiers.direction === 'input' &&
      !a.review_required_reasons.length &&
      /^max(?:imum)?\.? input voltage:?$/i.test(fact.metadata.source_label ?? '')
    )
      return {
        quantity: 'input_voltage_nameplate_max',
        unit: 'V',
        target: a.target,
        value: a.normalized_value,
        basis: 'absolute',
        mode: 'unknown',
        direction: 'input',
        domain: 'unknown',
        conditions: extra,
        review: 'input_voltage_observation',
        use: 'reference',
      };
  }
  // The single-model sheet, SKU-owned table and variant schedule have
  // different evidence obligations. Resolve only the exact scope guard
  // emitted by each producer, never a note, conflict or unknown context.
  if (
    !fact.human_source &&
    a.rule.interpreter === DETAILED_RATING_INTERPRETER &&
    typeof a.normalized_value === 'number' &&
    Number.isFinite(a.normalized_value) &&
    a.normalized_value > 0
  ) {
    const label = fact.metadata.source_label?.trim().replace(/:$/, '') ?? '';
    const notes = a.qualifiers.source_conditions ?? [];
    const reasons = a.review_required_reasons;
    const alternatives = fact.metadata.alternative_interpretations ?? [];
    const exact =
      fact.qualification_state === 'structurally_supported' &&
      !alternatives.length &&
      !reasons.length;
    const shared =
      fact.qualification_state === 'ambiguous' &&
      fact.metadata.applicability.kind === 'unresolved' &&
      alternatives.length === 1 &&
      alternatives[0] === reasons[0];
    if (
      shared &&
      fact.qualifier_version === PDF_PV_SCOPE &&
      reasons.length === 1 &&
      reasons[0] === COMMON_CELL_REVIEW &&
      a.qualifiers.rating_basis === 'rated' &&
      notes.length === 1 &&
      ((a.target === 'electrical.charge_current_a' && /^rated charging current$/i.test(label)) ||
        (a.target === 'electrical.output_current_a' &&
          /^rated battery \(output\) current$/i.test(label)))
    )
      return {
        quantity: 'rated_charge_current',
        target: a.target,
        value: a.normalized_value,
        unit: 'A',
        mode: 'charging',
        basis: 'rated',
        direction: 'output',
        domain: 'dc',
        conditions: [],
        review: 'shared_charging_current',
      };
    const pdf = fact.qualifier_version === PDF_PV_SCOPE;
    const html = fact.qualifier === 'source-product-html' && fact.qualifier_version === '3.0.0';
    if (html && exact && a.target === 'weight_kg' && /^weight$/i.test(label))
      return {
        quantity: 'mass',
        target: a.target,
        value: a.normalized_value,
        unit: 'kg',
        mode: 'all',
        basis: 'body',
        direction: 'none',
        domain: 'none',
        conditions: [],
        review: 'body_mass',
        use: 'physical',
      };
    const key = nameplateQuantity(label);
    if ((pdf || html) && key && a.qualifiers.direction === 'output') {
      const quantity = 'pv_' + key;
      const unit = key === 'pmax' ? 'W' : key === 'isc' || key === 'imp' ? 'A' : 'V';
      const base = {
        quantity,
        target: a.target,
        value: a.normalized_value,
        unit,
        mode: 'pv_reference',
        basis: 'measurement',
        direction: 'output',
      } as const;
      if ((exact && key !== 'isc') || (moduleCurrent && key === 'isc'))
        return {
          ...base,
          domain: 'unknown',
          review: 'pv_nameplate',
          conditions: [],
          use: 'reference',
        };
      if (
        pdf &&
        shared &&
        reasons[0] === SHARED_PANEL_REVIEW &&
        reasons.length === (key === 'isc' ? 2 : 1) &&
        a.qualifiers.electrical_domain === 'dc' &&
        /^electrical data\s*\(STC\)$/i.test(notes[1] ?? '')
      ) {
        const refs = notes.flatMap((t) => sharedModuleReference(t) ?? []);
        if (refs.length !== 1) return;
        const { temperature, irradiance, spectrum } = refs[0]!;
        const reference = conditions(
          ['module_temperature_c', temperature, 'degC'],
          ['irradiance_w_m2', irradiance, 'W/m2'],
          ['spectrum', spectrum, 'text'],
        );
        if (
          key === 'pmax' &&
          notes.length === 5 &&
          /^power output tolerance\s*-\s*pmax \(w\)$/i.test(notes[3]!)
        )
          return {
            ...base,
            domain: 'dc',
            review: 'pv_toleranced_power',
            conditions: reference,
            use: 'reference',
          };
        if (notes.length === 3)
          return { ...base, domain: 'dc', review: 'pv_shared_reference', conditions: reference };
      }
    }
  }
  if (
    (a.review_required_reasons.length && !moduleCurrent) ||
    fact.human_source ||
    fact.metadata.alternative_interpretations?.length
  )
    return;
  const target = a.target,
    value = a.normalized_value,
    q = a.qualifiers,
    label = fact.metadata.source_label?.trim().replace(/\s+/g, ' ') ?? '';
  const schedule = fact.qualifier_version === PDF_RATING_SCHEDULE;
  const notes = q.source_conditions ?? [];
  const body = (
    quantity: string,
    unit: string,
    mode: string,
    basis: Fact['basis'],
    direction: Fact['direction'],
    domain: Fact['electrical_domain'],
    extra: Partial<ConsumerMeaning> = {},
  ): ConsumerMeaning | undefined => {
    if (
      !(typeof value === 'number' && Number.isFinite(value)) &&
      !(
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        typeof value.min === 'number' &&
        typeof value.max === 'number' &&
        value.min <= value.max
      )
    )
      return;
    return {
      quantity,
      target,
      value: value as ConsumerMeaning['value'],
      unit,
      mode,
      basis,
      direction,
      domain,
      conditions: [],
      ...extra,
    };
  };
  if (
    a.rule.interpreter === ENGINEERING_RATING_INTERPRETER &&
    target === 'electrical.continuous_current_a' &&
    q.rating_basis === 'continuous' &&
    /^max\.? continuous load current$/i.test(label) &&
    notes.length === 1
  )
    return body('contact_current', 'A', 'all', 'continuous', 'output', 'dc', {
      review: 'contact_carry',
      conditions: conditions(['duty', 'continuous', 'text']),
    });
  if (
    a.rule.interpreter === ENGINEERING_RATING_INTERPRETER &&
    q.rating_basis === 'nominal' &&
    notes.length === 1
  ) {
    for (const direction of ['input', 'output'] as const) {
      if (
        target === 'electrical.' + direction + '_voltage_v' &&
        q.direction === direction &&
        /^nominal (input|output) voltage\s*\(side [a-z0-9-]+\)$/i
          .exec(label)?.[1]
          ?.toLowerCase() === direction
      )
        return body(
          direction + '_voltage_nominal',
          'V',
          'all',
          'nominal',
          direction,
          dcSide?.direction === direction ? 'dc' : (q.electrical_domain ?? 'unknown'),
          dcSide?.direction === direction ? { review: 'nominal_dc_side' } : { use: 'reference' },
        );
    }
  }
  // Peak efficiency is only a strict reference observation. The loaded
  // operating point and guaranteed efficiency remain unknown.
  if (
    a.rule.interpreter === SEMANTIC_RULE_INTERPRETER &&
    schedule &&
    target === 'efficiency_fraction' &&
    /^peak efficiency$/i.test(label) &&
    q.comparison === 'greater_than' &&
    q.rating_basis === 'peak' &&
    typeof value === 'number' &&
    value > 0 &&
    value < 1 &&
    notes.some((t) => /^dc-ac power inverter$/i.test(t))
  ) {
    const readings = ambientTemperatures(notes);
    if (readings.length === 1)
      return body('peak_efficiency_greater_than', 'fraction', 'inversion', 'peak', 'none', 'none', {
        conditions: conditions(['ambient_temperature_c', readings[0]!, 'degC']),
        use: 'reference',
      });
  }
  if (a.rule.interpreter !== DETAILED_RATING_INTERPRETER) return;
  if (
    target === 'weight_kg' &&
    (fact.qualifier_version === OWNED_TABLE_MEASUREMENT || /^weight$/i.test(label))
  )
    return body('mass', 'kg', 'all', 'body', 'none', 'none', {
      review: 'body_mass',
      use: 'physical',
    });
  if (
    fact.qualifier_version === OWNED_TABLE_MEASUREMENT &&
    target === 'thermal.operating_temperature_range_c' &&
    notes.some((t) => /^full load:/i.test(t))
  )
    return body('ambient_temperature_range', 'degC', 'all', 'operating', 'none', 'none', {
      review: 'full_load_ambient',
      conditions: conditions(['load_fraction', 1, 'fraction']),
    });
  const variant = scopedReview && monitorVariant(fact);
  if (
    variant &&
    target === 'electrical.input_voltage_v' &&
    q.electrical_domain === 'dc' &&
    q.direction === 'input' &&
    a.normalized_unit === 'V' &&
    !q.rating_basis
  )
    return body('input_voltage_range', 'V', 'supply', 'operating', 'input', 'dc', {
      review: 'monitor_variant',
      conditions: conditions(['supply_variant_v', variant, 'V']),
    });
  const operatingPoint = scopedReview && loadOperatingPoint(fact);
  if (
    operatingPoint &&
    a.rule.interpreter === DETAILED_RATING_INTERPRETER &&
    q.electrical_domain === 'dc' &&
    q.direction === 'input' &&
    target === 'electrical.input_current_a' &&
    value === operatingPoint.current
  )
    return body('dc_load_draw', 'A', 'all', 'measurement', 'input', 'dc', {
      review: 'load_operating_point',
      conditions: conditions(
        ['speed', operatingPoint.speed, 'text'],
        ['input_voltage_v', operatingPoint.voltage, 'V'],
      ),
    });
  if (!schedule) return;
  if (
    fact.evidence?.some((e) => e.role === 'context' && e.note === STRUCTURED_RATING) &&
    fact.qualification_state === 'structurally_supported' &&
    ['exact_product', 'exact_mpn_or_sku'].includes(fact.metadata.applicability.kind) &&
    fact.metadata.applicability.value === fact.metadata.raw_identifier &&
    q.electrical_domain === 'dc' &&
    notes[0] === label.replace(/:$/, '')
  ) {
    const scope = notes.slice(1);
    if (
      target === 'electrical.input_current_a' &&
      q.direction === 'input' &&
      q.rating_basis === 'maximum' &&
      /^max(?:imum)?\.? input short[- ]circuit current:?$/i.test(label) &&
      panelIscNote(scope) &&
      typeof value === 'number' &&
      value > 0
    )
      return body('max_input_isc', 'A', 'pv_input', 'absolute', 'input', 'dc', {
        review: 'panel_isc',
      });
    const owner = voltageOwner(scope, fact.metadata.raw_identifier);
    const direction = /^(?:dc )?(input|output) voltage range:?$/i.exec(label)?.[1]?.toLowerCase();
    if (
      (direction === 'input' || direction === 'output') &&
      direction === q.direction &&
      target === 'electrical.' + direction + '_voltage_v' &&
      typeof value === 'object' &&
      (owner === 'charger' || (owner === 'solar' && direction === 'input'))
    )
      return body(direction + '_voltage_range', 'V', 'charging', 'operating', direction, 'dc', {
        review: owner === 'solar' ? 'pv_input_voltage' : 'charger_voltage',
      });
  }
  if (
    target === 'battery.nominal_capacity_ah' &&
    q.product_role === 'battery' &&
    q.rating_basis === 'rated' &&
    typeof value === 'number'
  ) {
    const protocol = testProtocol(fact, value);
    if (protocol)
      return body('tested_capacity', 'Ah', 'discharge', 'measurement', 'output', 'dc', {
        conditions: protocol,
      });
  }
  if (q.rating_basis === 'rated' && notes.some((x) => /^electrical parameters$/i.test(x))) {
    if (
      target === 'electrical.rated_power_w' &&
      /^pv rated charge power$/i.test(label) &&
      typeof q.battery_voltage_v === 'number' &&
      q.battery_voltage_v > 0
    )
      return typeof value === 'number'
        ? controllerRating('charge_power_limit', value, q.battery_voltage_v)
        : undefined;
    if (
      target === 'electrical.charge_current_a' &&
      /^rated charg(?:e|ing) current$/i.test(label) &&
      typeof value === 'number'
    )
      return controllerRating('rated_charge_current', value);
    if (
      target === 'electrical.discharge_current_a' &&
      /^rated discharge current$/i.test(label) &&
      typeof value === 'number'
    )
      return controllerRating('rated_discharge_current', value);
  }
  if (
    target === 'electrical.input_voltage_v' &&
    q.electrical_domain === 'dc' &&
    q.rating_basis === 'maximum' &&
    /^supply voltage$/i.test(label) &&
    /^positive up to /i.test(String(fact.metadata.raw_value))
  )
    return body('supply_voltage_ceiling', 'V', 'all', 'absolute', 'input', 'dc', {
      review: 'distribution_supply',
    });
  const refs = notes.flatMap((s) => declaredStc(s) ?? []);
  if (refs.length === 1 && q.electrical_domain === 'dc' && q.direction === 'output') {
    const { temperature, irradiance, spectrum } = refs[0]!;
    const scope = conditions(
      ['module_temperature_c', temperature, 'degC'],
      ['irradiance_w_m2', irradiance, 'W/m2'],
      ['spectrum', spectrum, 'text'],
    );
    for (const [field, token, quantity, unit] of [
      ['rated_power_w', 'pmax', 'pv_pmax', 'W'],
      ['pv_open_circuit_voltage_v', 'voc', 'pv_voc', 'V'],
      ['output_voltage_v', 'vmp', 'pv_vmp', 'V'],
      ['output_current_a', 'imp', 'pv_imp', 'A'],
      ['output_current_a', 'isc', 'pv_isc', 'A'],
    ] as const)
      if (
        (token !== 'isc' || moduleCurrent) &&
        target === 'electrical.' + field &&
        label.toLowerCase().includes('(' + token + ')')
      )
        return body(quantity, unit, 'pv_reference', 'measurement', 'output', 'dc', {
          review: 'pv_reference',
          conditions: scope,
        });
  }
  if (
    target === 'electrical.input_voltage_v' &&
    q.electrical_domain === 'dc' &&
    /^DC input voltage$/i.test(label) &&
    typeof value === 'object'
  )
    return body('input_voltage_range', 'V', 'inversion', 'operating', 'input', 'dc', {
      review: 'inverter_input',
    });
  const temp = /^([+-]?\d+(?:\.\d+)?) °C$/.exec(q.temperature_context ?? '');
  if (temp && notes.includes('Electrical') && /^((continuous|peak) power rating)/i.test(label)) {
    const duration = /^([1-9]\d*) minutes?$/i.exec(q.duration ?? '');
    if (
      (target === 'electrical.peak_power_w' && q.rating_basis === 'peak' && duration) ||
      (target === 'electrical.continuous_power_w' && q.rating_basis === 'continuous' && !q.duration)
    )
      return body(
        'output_power',
        'W',
        'inversion',
        duration ? 'peak' : 'continuous',
        'output',
        'ac',
        {
          review: 'inverter_output',
          conditions: [
            ...conditions(['ambient_temperature_c', Number(temp[1]), 'degC']),
            ...(duration ? conditions(['duration_s', Number(duration[1]) * 60, 's']) : []),
          ],
        },
      );
  }
  if (q.electrical_domain !== 'dc' || q.direction !== 'input') return;
  if (
    target === 'electrical.input_current_a' &&
    q.rating_basis === 'continuous' &&
    /^rated continuous dc input current$/i.test(label)
  )
    return body('continuous_dc_draw', 'A', 'inversion', 'continuous', 'input', 'dc', {
      review: 'inverter_input',
    });
  const points = ambientTemperatures(notes);
  if (points.length !== 1 || !notes.some((t) => /dc-ac power inverter/i.test(t))) return;
  const at = conditions(['ambient_temperature_c', points[0]!, 'degC']);
  if (target === 'electrical.input_voltage_v' && q.rating_basis === 'nominal')
    return body('input_voltage_nominal', 'V', 'inversion', 'nominal', 'input', 'dc', {
      conditions: at,
      use: 'reference',
    });
  if (
    target === 'electrical.idle_current_a' &&
    q.comparison === 'less_than' &&
    /^dc input current at no load$/i.test(label)
  )
    return body('no_load_current_less_than', 'A', 'inversion', 'measurement', 'input', 'dc', {
      conditions: [...at, ...conditions(['output_power_w', 0, 'W'])],
    });
  return;
}

// These mapped schedules have a literal and a dimension but insufficient
// scope for an executable property. Preserve every note in order, including
// a test point, derating, stated maxima and time window. Never reinterpret a
// maximum as continuous, an unlocated temperature as ambient, or a product
// option as a selected setting. Stronger interpretations take precedence.
export function scheduleObservation(
  fact: QualifiedFactArtifact,
  a: SemanticAssertion,
): ConsumerMeaning | undefined {
  if (
    fact.human_source ||
    fact.qualification_state !== 'structurally_supported' ||
    ![SUPPLY_SCHEDULE, PDF_RATING_SCHEDULE].includes(fact.qualifier_version ?? '') ||
    ![ENGINEERING_RATING_INTERPRETER, DETAILED_RATING_INTERPRETER].includes(a.rule.interpreter) ||
    a.review_required_reasons.length ||
    fact.metadata.alternative_interpretations?.length ||
    !['exact_product', 'exact_mpn_or_sku', 'exact_sku'].includes(fact.metadata.applicability.kind)
  )
    return;
  const q = a.qualifiers;
  const units: Record<string, string> = {
    'electrical.input_voltage_v': 'V',
    'electrical.output_voltage_v': 'V',
    'electrical.input_current_a': 'A',
    'electrical.output_current_a': 'A',
    'electrical.output_power_w': 'W',
    'electrical.nominal_voltage_v': 'V',
    'battery.nominal_energy_wh': 'Wh',
    'battery.nominal_capacity_ah': 'Ah',
    'electrical.charge_current_a': 'A',
    'electrical.discharge_current_a': 'A',
    'thermal.operating_temperature_range_c': 'degC',
  };
  const value = a.normalized_value;
  if (
    !Object.hasOwn(units, a.target) ||
    a.normalized_unit !== units[a.target] ||
    !(
      (typeof value === 'number' && Number.isFinite(value)) ||
      (value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        typeof value.min === 'number' &&
        typeof value.max === 'number' &&
        value.min <= value.max)
    )
  )
    return;
  const declared = q.rating_basis;
  const basis =
    declared === 'rated' ||
    declared === 'nominal' ||
    declared === 'continuous' ||
    declared === 'peak'
      ? declared
      : 'descriptive';
  const direction = q.direction === 'input' || q.direction === 'output' ? q.direction : 'unknown';
  const domain =
    q.electrical_domain === 'dc' || q.electrical_domain === 'ac' ? q.electrical_domain : 'unknown';
  const conditionList: Fact['conditions'] = [];
  for (const [key, text] of Object.entries({
    stated_basis: declared,
    stated_duration: q.duration,
    measurement_basis: q.measurement_basis,
  })) {
    if (text) conditionList.push({ key, value: text, unit: 'text' });
  }
  for (const [i, text] of (q.source_conditions ?? []).entries())
    conditionList.push({ key: 'source_note_' + i, value: text, unit: 'text' });
  return {
    quantity: 'observation_' + a.target.replaceAll('.', '_'),
    target: a.target,
    value: value as ConsumerMeaning['value'],
    unit: units[a.target]!,
    mode: 'unknown',
    basis,
    direction,
    domain,
    conditions: conditionList,
    review: 'schedule_observation',
    use: 'reference',
  };
}
