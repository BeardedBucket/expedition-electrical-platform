import { PDF_POSITIONED_SPECIFICATIONS } from './pdf-positioned-specifications.js';
import { supplyMeaning } from './printed-supply.js';
import { protectionNameplateMeaning } from './protection-nameplate.js';
import {
  qualifiedEngineeringProperties,
  canonicalEngineeringTargetDefinitions,
} from '@expedition/engineering-core';
import type { JsonValue } from './contracts.js';
import { artifactDigest, type QualifiedFactArtifact } from './production-contracts.js';
import { isQualificationProvenance, isSourceSemanticContext } from './qualified-context.js';
import type { SemanticAssertion, SourceRatingQualifiers } from './semantic-rules.js';
import { parseExactUnitValue } from './units.js';
import { engineeringRatingMeaning } from './engineering-rating-meaning.js';
import {
  PDF_OWNED_SPECIFICATION_SECTION,
  PDF_ORDERED_VARIANT_CURRENT,
  PDF_SHARED_RATING_REVIEW,
  PDF_RATING_SCHEDULE,
} from './pdf-layout-qualification.js';
import { scheduleRating } from './schedule-rating-meaning.js';
import { STRUCTURED_RATING } from './structured-rating.js';
import {
  PDF_PV_SCOPE,
  SHARED_PANEL_REVIEW,
  nameplateQuantity,
  panelQuantity,
  moduleTitle,
} from './pdf-module-schedule.js';
import { COMMON_CELL_REVIEW } from './pdf-common-ratings.js';
import { columnMassKg, OWNED_TABLE_MEASUREMENT } from './model-column-qualification.js';
import { DETAILED_RATING_ROW, EXPLICIT_RATING_ROW } from './model-column-qualification.js';
import {
  PUBLICATION_SPECIFICATION_LIST,
  PUBLICATION_CONVERSION_DECLARATION,
} from './publication-owned-specifications.js';

export const PUBLICATION_RATING_INTERPRETER = 'publication-ratings.v1';
export const BATTERY_PROTECTION_RATING_INTERPRETER = 'battery-protection-rating.v1';
export const BATTERY_SYSTEM_NOMINAL_INTERPRETER = 'battery-system-nominal-voltage.v1';
export const OPERATING_ROW_INTERPRETER = 'publication-operating-row.v1';
export const ENGINEERING_RATING_INTERPRETER = 'publication-engineering-rating.v1';
export const DETAILED_RATING_INTERPRETER = 'publication-engineering-rating.v2';
export const isPublicationRatingInterpreter = (value: string) =>
  value === PUBLICATION_RATING_INTERPRETER ||
  value === BATTERY_PROTECTION_RATING_INTERPRETER ||
  value === BATTERY_SYSTEM_NOMINAL_INTERPRETER ||
  value === OPERATING_ROW_INTERPRETER ||
  value === ENGINEERING_RATING_INTERPRETER ||
  value === DETAILED_RATING_INTERPRETER;

export function recognizeEngineeringRating(
  fact: QualifiedFactArtifact,
): SemanticAssertion | undefined {
  const nameplate = protectionNameplateMeaning(fact);
  if (nameplate)
    return assertion(
      fact,
      cleanLabel(fact),
      'protection.nominal_current',
      nameplate.value,
      {
        rating_basis: 'nominal',
        source_conditions: [nameplate.kind, fact.metadata.source_wording ?? cleanLabel(fact)],
      },
      'qualified',
      DETAILED_RATING_INTERPRETER,
    );
  const supply = supplyMeaning(fact);
  if (supply)
    return assertion(
      fact,
      cleanLabel(fact),
      supply.target,
      supply.value,
      {
        direction: 'input',
        ...(supply.dc ? { electrical_domain: 'dc' } : {}),
        source_conditions: [cleanLabel(fact), ...(fact.metadata.conditions ?? [])],
      },
      'qualified',
      DETAILED_RATING_INTERPRETER,
    );
  const version = fact.qualifier_version;
  if (
    version === PDF_PV_SCOPE ||
    (fact.qualifier === 'source-product-html' && version === '3.0.0')
  ) {
    if (
      fact.metadata.applicability.kind === 'unresolved' &&
      fact.metadata.alternative_interpretations?.some(
        (r) => r === SHARED_PANEL_REVIEW || r === COMMON_CELL_REVIEW,
      )
    ) {
      const rating = scheduleRating(fact);
      if (!rating) return;
      return {
        ...assertion(
          fact,
          cleanLabel(fact),
          rating.target,
          rating.value,
          rating.scope,
          'qualified',
          DETAILED_RATING_INTERPRETER,
        ),
        review_required_reasons: [
          ...fact.metadata.alternative_interpretations,
          ...(rating.question ? [rating.question] : []),
        ],
      };
    }
    return moduleNameplate(fact);
  }
  if (
    version === STRUCTURED_RATING ||
    (version === PDF_RATING_SCHEDULE && !engineeringRatingMeaning(fact)) ||
    version === PDF_RATING_SCHEDULE + '+pdf-partial-context.v1'
  ) {
    const rating = scheduleRating(fact);
    const row = rating
      ? assertion(
          fact,
          cleanLabel(fact),
          rating.target,
          rating.value,
          rating.scope,
          'qualified',
          DETAILED_RATING_INTERPRETER,
        )
      : recognizeExplicitRating(fact);
    if (!row) return;
    const reasons = [
      ...new Set([
        ...(fact.metadata.alternative_interpretations ?? []),
        ...row.review_required_reasons,
        ...(rating?.question ? [rating.question] : []),
        ...(version !== PDF_RATING_SCHEDULE && version !== STRUCTURED_RATING ? [partialNote] : []),
      ]),
    ];
    if (
      !['exact_product', 'exact_mpn_or_sku'].includes(fact.metadata.applicability.kind) &&
      !reasons.length
    )
      return;
    return { ...row, review_required_reasons: reasons };
  }
  if (version === OWNED_TABLE_MEASUREMENT) return recognizeDetailedRow(fact);
  if (
    [
      PDF_OWNED_SPECIFICATION_SECTION,
      PDF_ORDERED_VARIANT_CURRENT,
      PUBLICATION_SPECIFICATION_LIST,
      PUBLICATION_CONVERSION_DECLARATION,
    ].includes(fact.qualifier_version ?? '')
  )
    return recognizeOwnedSpecification(fact) ?? recognizeExplicitRating(fact);
  if (fact.qualifier_version === DETAILED_RATING_ROW)
    return recognizeDetailedRow(fact) ?? recognizeExplicitRating(fact);
  if (fact.qualifier_version === EXPLICIT_RATING_ROW) return recognizeExplicitRating(fact);
  const rating = engineeringRatingMeaning(fact);
  if (!rating) return;
  const scope: SourceRatingQualifiers = {
    ...(rating.direction ? { direction: rating.direction } : {}),
    ...(rating.domain ? { electrical_domain: rating.domain } : {}),
    ...(rating.maximum
      ? { rating_basis: 'maximum' }
      : rating.basis === 'continuous'
        ? { rating_basis: 'continuous' }
        : {}),
    source_conditions: [cleanLabel(fact), ...(fact.metadata.conditions ?? [])],
  };
  const proposed = assertion(
    fact,
    cleanLabel(fact),
    rating.target,
    rating.value,
    scope,
    'qualified',
    ENGINEERING_RATING_INTERPRETER,
  );
  return rating.review === 'shared_model_cell'
    ? { ...proposed, review_required_reasons: [PDF_SHARED_RATING_REVIEW] }
    : proposed;
}

const scopedSpecificationTargets: Record<string, { target: string; question: string }> = {
  wattage: {
    target: 'electrical.rated_power_w',
    question: 'What operating point and rating basis does this wattage describe?',
  },
  'operating voltage': {
    target: 'electrical.output_voltage_v',
    question:
      'What device terminal, electrical domain and operating point does this voltage describe?',
  },
  current: {
    target: 'electrical.output_current_a',
    question: 'What device terminal, operating point and rating basis does this current describe?',
  },
  'rated voltage at pmax': {
    target: 'electrical.output_voltage_v',
    question: 'Which printed reference conditions apply to the maximum-power point?',
  },
  'rated current at pmax': {
    target: 'electrical.output_current_a',
    question: 'Which printed reference conditions apply to the maximum-power point?',
  },
  'open circuit voltage': {
    target: 'electrical.pv_open_circuit_voltage_v',
    question:
      'Does this open-circuit voltage apply to the generating terminals, and at which source reference conditions?',
  },
  'short circuit current': {
    target: 'electrical.output_current_a',
    question:
      'Which generating terminals and test conditions own this short-circuit value? It cannot supply a continuous rating.',
  },
  'declared conversion input voltage': {
    target: 'electrical.input_voltage_v',
    question:
      'Which DC input port, permitted voltage interval and mode own this stated conversion point?',
  },
  'declared conversion ac power': {
    target: 'electrical.rated_power_w',
    question:
      'What continuous duty, temperature and voltage conditions apply to this AC power value?',
  },
  'declared conversion output voltage': {
    target: 'electrical.output_voltage_v',
    question: 'Which AC output port and permitted tolerance apply to this stated voltage?',
  },
  'declared conversion output frequency': {
    target: 'electrical.frequency_hz',
    question:
      'Does this state a fixed frequency or an available setting, and which port and mode does it govern?',
  },
};

function recognizeOwnedSpecification(fact: QualifiedFactArtifact): SemanticAssertion | undefined {
  // Ordinary list items carry their original generic DOM locator. Only
  // direct, separately model-qualified list rows may use that locator.
  if (
    !exactDocumentRow(fact, 'html') &&
    !exactDocumentRow(fact) &&
    !(
      fact.qualifier_version === PUBLICATION_SPECIFICATION_LIST &&
      fact.qualifier === 'source-product-html' &&
      exactDocumentRow(fact, 'generic') &&
      fact.evidence?.some(
        (e) => e.role === 'value' && /\/(?:ul|ol)\[\d+\]\/li\[\d+\]$/.test(e.locator?.path ?? ''),
      )
    )
  )
    return;
  const label = cleanLabel(fact);
  const orderedCurrent = fact.qualifier_version === PDF_ORDERED_VARIANT_CURRENT;
  const meaning =
    orderedCurrent && /^rated current$/i.test(label)
      ? {
          target: 'electrical.continuous_current_a',
          question:
            'Is this the continuous current of the exact device and circuit, under the applicable test conditions?',
        }
      : Object.hasOwn(scopedSpecificationTargets, label.toLowerCase())
        ? scopedSpecificationTargets[label.toLowerCase()]
        : undefined;
  if (!meaning || typeof fact.metadata.raw_value !== 'string') return;
  const amount = parseExactUnitValue(fact.metadata.raw_value, fact.metadata.source_unit);
  if (
    !amount ||
    amount.unit.dimension !== canonicalEngineeringTargetDefinitions[meaning.target]?.dimension
  )
    return;
  const value = amount.unit.toCanonical(amount.value);
  if (!Number.isFinite(value) || value <= 0) return;
  const context = (fact.evidence ?? []).flatMap((ev) =>
    ev.role === 'qualifier' && ev.text ? [ev.text] : [],
  );
  const typicalUnderLoad = fact.metadata.conditions?.some((condition) =>
    /^operating voltage and current are typical values when tested under load at AM/i.test(
      condition,
    ),
  );
  const question = typicalUnderLoad
    ? 'Which generating terminals, irradiance and cell temperature apply at this typical under-load point?'
    : meaning.question;
  const proseBasis =
    fact.qualifier_version === PUBLICATION_CONVERSION_DECLARATION &&
    label === 'Declared conversion AC power'
      ? fact.metadata.conditions?.find(
          (value): value is 'peak' | 'continuous' => value === 'peak' || value === 'continuous',
        )
      : undefined;
  return {
    ...assertion(
      fact,
      label,
      meaning.target,
      value,
      {
        ...(proseBasis ? { rating_basis: proseBasis } : {}),
        source_conditions: [...new Set([label, ...context, ...(fact.metadata.conditions ?? [])])],
      },
      'qualified',
      DETAILED_RATING_INTERPRETER,
    ),
    review_required_reasons: [question, ...(fact.metadata.alternative_interpretations ?? [])],
  };
}

function recognizeDetailedRow(fact: QualifiedFactArtifact): SemanticAssertion | undefined {
  if (!exactDocumentRow(fact, 'html') && !exactDocumentRow(fact)) return;
  const label = cleanLabel(fact);
  if (typeof fact.metadata.raw_value !== 'string') return;
  const raw = [fact.metadata.raw_value, fact.metadata.source_unit].filter(Boolean).join(' ');
  const conditions = [
    label,
    ...(fact.metadata.conditions ?? []),
    ...(fact.evidence ?? []).flatMap((ev) => (ev.role === 'qualifier' && ev.text ? [ev.text] : [])),
  ];
  const propose = (
    target: string,
    value: JsonValue,
    qualifiers: SourceRatingQualifiers,
    question?: string,
  ) => ({
    ...assertion(
      fact,
      label,
      target,
      value,
      {
        ...qualifiers,
        source_conditions: [...new Set(conditions)],
      },
      'qualified',
      DETAILED_RATING_INTERPRETER,
    ),
    review_required_reasons: [
      ...(fact.metadata.alternative_interpretations ?? []),
      ...(question ? [question] : []),
    ],
  });

  if (fact.qualifier_version === OWNED_TABLE_MEASUREMENT) {
    const mass = columnMassKg(label, raw);
    if (mass !== undefined) return propose('weight_kg', mass, {});
  }
  if (fact.qualifier_version === OWNED_TABLE_MEASUREMENT && /^weight$/i.test(label)) {
    // Only a single, model-owned cell can present the same mass twice.
    // Use the existing precision-overlap rule, retaining both literals.
    const mass = compatiblePrintedMass(raw.replace(/kg\s+(?=\d)/i, 'kg / '), undefined);
    if (mass) {
      conditions.push(raw);
      return propose('weight_kg', mass, {});
    }
  }

  const dc = /^DC\s+V\s*\((In|Out)\)$/i.exec(label);
  const amps = /^amps\s+(in|out)$/i.exec(label);
  const unitHeading = /^(volts|amps)$/i.exec(label);
  if ((dc || amps || unitHeading) && /^\d+(?:\.\d+)?$/.test(raw)) {
    const value = Number(raw);
    if (value <= 0 || !Number.isFinite(value)) return;
    const direction = ((dc ?? amps)?.[1] ?? 'in').toLowerCase() === 'in' ? 'input' : 'output';
    const dimension = amps || /^amps$/i.test(label) ? 'current' : 'voltage';
    return propose(
      `electrical.${direction}_${dimension}_${dimension === 'current' ? 'a' : 'v'}`,
      value,
      { ...(unitHeading ? {} : { direction }), ...(dc ? { electrical_domain: 'dc' } : {}) },
      dc
        ? 'Does this single sided voltage state a nominal setting or an operating limit?'
        : amps
          ? 'Does this sided current state a nominal draw, continuous rating, or maximum?'
          : 'Which port, electrical domain and rating basis does this column describe?',
    );
  }
  if (/^operating voltage range$/i.test(label)) {
    const parsed = /^(\d+(?:\.\d+)?)\s*(?:[-–]|to)\s*(\d+(?:\.\d+)?)\s*V$/i.exec(raw);
    if (!parsed) return;
    const [min, max] = parsed.slice(1).map(Number);
    if (!Number.isFinite(max) || min <= 0 || min > max) return;
    return propose(
      'electrical.input_voltage_v',
      { min, max },
      {},
      'Which physical port and direction does the published operating voltage range govern?',
    );
  }
  if (/^operating (?:ambient )?temperature range$/i.test(label)) {
    const parsed =
      /^Full load:\s*([+-]?\d+(?:\.\d+)?)\s*°C\s+to\s+([+-]?\d+(?:\.\d+)?)\s*°C\s*\(up to (\d+(?:\.\d+)?)% of nominal load at ([+-]?\d+(?:\.\d+)?)\s*°C\)$/i.exec(
        raw.replace(/−/g, '-'),
      );
    if (!parsed) return;
    const [min, max, partial, at] = parsed.slice(1).map(Number);
    if (min < -273.15 || min > max || max >= at || partial <= 0 || partial >= 100) return;
    // The printed full-load interval and explicit partial-load point do not
    // define a continuous derating curve between them.
    conditions.push(raw);
    return propose(
      'thermal.operating_temperature_range_c',
      { min, max },
      {},
      fact.qualifier_version === OWNED_TABLE_MEASUREMENT
        ? undefined
        : 'Which installed load and temperature apply? The partial-load point does not define a derating curve.',
    );
  }
}

/** Specific printed quantities on explicitly owned rows can be proposed
 * without assigning physical ports or assuming unprinted load conditions. */
function recognizeExplicitRating(fact: QualifiedFactArtifact): SemanticAssertion | undefined {
  if (fact.human_source || !fact.document_extraction || typeof fact.metadata.raw_value !== 'string')
    return;
  const label = cleanLabel(fact).replace(/:\s*$/, '');
  const wireSide = /^nominal (input|output) voltage(?:\s*\(side [a-z0-9]+\))?$/i.exec(label);
  const continuous =
    /^(?:max(?:imum)?\.?\s+)?continuous (load|discharge|charge|input|output) current$/i.exec(label);
  const nominal = /^nominal voltage$/i.test(label);
  const maximum = /^max(?:imum)?\.? (input|output) current$/i.exec(label);
  const pv =
    fact.evidence?.some(
      (ev) =>
        ev.role === 'qualifier' && /^electrical data\s*\|\s*(?:STC|NMOT)\*?$/i.test(ev.text ?? ''),
    ) &&
    (/^open circuit voltage\s*\(Voc\)$/i.test(label)
      ? 'electrical.pv_open_circuit_voltage_v'
      : /^(?:nominal )?max(?:imum)?\.? power\s*\(Pmax\)$/i.test(label)
        ? 'electrical.rated_power_w'
        : undefined);
  if (!wireSide && !continuous && !nominal && !maximum && !pv) return;
  const direction =
    wireSide?.[1].toLowerCase() ?? continuous?.[1].toLowerCase() ?? maximum?.[1].toLowerCase();
  const target =
    pv ||
    (nominal
      ? 'electrical.nominal_voltage_v'
      : wireSide
        ? direction === 'input'
          ? 'electrical.input_voltage_v'
          : 'electrical.output_voltage_v'
        : direction === 'load'
          ? 'electrical.continuous_current_a'
          : `electrical.${direction}_current_a`);
  const literal = [fact.metadata.raw_value, fact.metadata.source_unit].filter(Boolean).join(' ');
  // A printed dual-temperature reference belongs to this rating. Keep the
  // complete clause, including any control qualifier, in source conditions.
  const atTemperature = maximum
    ? /^(\d+(?:\.\d+)?\s*A)\s*@\s*([+-]?\d+(?:\.\d+)?)\s*°F\s*\(([+-]?\d+(?:\.\d+)?)\s*°C\)(?:\s+with adjustable current limit)?$/i.exec(
        literal,
      )
    : undefined;
  if (atTemperature && Number(atTemperature[2]) !== (Number(atTemperature[3]) * 9) / 5 + 32) return;
  const cellVoltage =
    nominal && fact.qualifier_version === DETAILED_RATING_ROW
      ? /^(\d+(?:\.\d+)?)\s*V(?:olts?)?\s*,?\s*\([1-9]\d* cells?\)$/i.exec(literal)
      : undefined;
  const n = parseExactUnitValue(
    cellVoltage ? cellVoltage[1] + ' V' : (atTemperature?.[1] ?? literal),
  );
  const contract = canonicalEngineeringTargetDefinitions[target];
  if (!contract || !n || n.unit.dimension !== contract.dimension) return;
  const value = n.unit.toCanonical(n.value);
  if (!Number.isFinite(value) || value <= 0) return;
  const conditions = [
    label,
    ...(atTemperature || cellVoltage ? [literal] : []),
    ...(fact.metadata.conditions ?? []),
    ...(fact.evidence ?? []).flatMap((ev) => (ev.role === 'qualifier' && ev.text ? [ev.text] : [])),
  ];
  const scope: SourceRatingQualifiers = {
    ...(direction === 'input' || direction === 'output' ? { direction } : {}),
    ...(pv
      ? { electrical_domain: 'dc' as const }
      : {
          rating_basis: wireSide || nominal ? 'nominal' : maximum ? 'maximum' : 'continuous',
        }),
    source_conditions: [...new Set(conditions)],
  };
  const reasons = [
    ...(!['exact_product', 'exact_mpn_or_sku'].includes(fact.metadata.applicability.kind)
      ? [fact.metadata.applicability.reason ?? 'Which model owns this source value?']
      : []),
    ...(fact.metadata.alternative_interpretations ?? []),
    ...(pv ? ['Which printed reference condition and footnote apply to this exact PV row?'] : []),
    // The passage gives a nominal setting or a load/current rating. Its
    // relationship to an installed port and operating point is separate.
  ];
  return {
    ...assertion(fact, label, target, value, scope, 'qualified', ENGINEERING_RATING_INTERPRETER),
    review_required_reasons: reasons,
  };
}

const partialNote =
  'Cross-page restrictions and table scope remain unresolved for partial PDF extraction.';
const unassignedPage = 'Unassigned source page context requires condition/section scope review.';
const noteScope = 'Source note scope is unresolved.';

const cableLabel = /^cable size to meet ratings\*?$/i;

// One source grammar owns the named service and duration for mapping,
// interface witnesses and review. A duration is never continuous duty.
export function positionedContactService(fact: QualifiedFactArtifact, label: string) {
  // This revision tag is supplied by the owned, positioned PDF qualifier.
  // Never compare the explanatory wording that follows the tag.
  if (
    fact.qualifier === 'production-qualified-fact' &&
    fact.metadata.applicability.reason?.startsWith(PDF_POSITIONED_SPECIFICATIONS + ':')
  )
    return contactScheduleLabel(label);
}
export function contactScheduleLabel(label: string) {
  const contact =
    /^(?:continuous(?: contact carry)? rating:?|(intermittent|cranking)(?: contact carry)? rating:\s*(\d+(?:\.\d+)?)\s*(min\.?|sec\.?|s)(?:\s*\([^()]+\))?)$/i.exec(
      label,
    );
  if (!contact) return;
  if (!contact[1]) return { duty: 'continuous' };
  return {
    duty: contact[1].toLowerCase(),
    duration_s: Number(contact[2]) * (/^min/i.test(contact[3]) ? 60 : 1),
  };
}
const batteryRoleLabel = /^product (?:type|role)$/i;
const descriptiveBatteryLabel = /^(?:continuous charge current|nominal voltage)$/i;
const batteryTypeLabel = /^battery type$/i;
const batteryProtectionLabel =
  /^battery (?:bms )?charg(?:e|ing) overcurrent (?:protection limit|trip current)$/i;
const explicitBatteryType =
  /^(?:(?:heated|bluetooth|deep[ -]cycle|rechargeable) )*(?:lifepo4|lithium[ -]ion|lead[ -]acid) battery$/i;
const batteryScalarTargets: Readonly<Record<string, string>> = {
  'nominal capacity': 'battery.nominal_capacity_ah',
  'nominal battery capacity': 'battery.nominal_capacity_ah',
  'maximum continuous charge current': 'battery.charge_current.maximum_continuous_a',
  'maximum continuous battery charge current': 'battery.charge_current.maximum_continuous_a',
  'battery charging voltage range': 'battery.charging_voltage_range_v',
};
const cleanLabel = (fact: QualifiedFactArtifact) =>
  fact.metadata.source_label?.trim().replace(/\s+/g, ' ') ?? '';

const exactDocumentRow = (
  fact: QualifiedFactArtifact,
  kind: 'html' | 'pdf' | 'generic' = 'pdf',
) => {
  const { metadata, document_extraction, evidence } = fact;
  return (
    document_extraction &&
    ['exact', 'structurally_supported'].includes(fact.qualification_state ?? '') &&
    ['exact_product', 'exact_mpn_or_sku', 'exact_sku'].includes(metadata.applicability.kind) &&
    metadata.applicability.value &&
    !fact.human_source &&
    !metadata.derivation &&
    metadata.derived_value === undefined &&
    metadata.duration === undefined &&
    metadata.revision_context === undefined &&
    metadata.temperature_context === undefined &&
    evidence?.some(
      (item) =>
        item.role === 'value' &&
        item.locator?.kind === kind &&
        item.source_reference?.digest === fact.source_capture.digest,
    )
  );
};

// These are nameplate statements, with their published labels. A reference
// temperature, irradiance and spectrum still require their own source. Keep
// Isc out of ordinary current projection even when its literal is clear.
function moduleNameplate(fact: QualifiedFactArtifact) {
  const html = fact.qualifier === 'source-product-html';
  if (
    !exactDocumentRow(fact, html ? 'html' : 'pdf') ||
    fact.metadata.conditions?.length ||
    fact.metadata.alternative_interpretations?.length ||
    typeof fact.metadata.raw_value !== 'string'
  )
    return;
  const label = cleanLabel(fact);
  const passages = (fact.evidence ?? []).filter(
    (e) => e.source_reference?.digest === fact.source_capture.digest && e.locator?.path && e.text,
  );
  const headers = passages.filter(
    (e) => e.role === 'applicability' && e.locator?.path?.endsWith('/cell[1]'),
  );
  const conditions = passages.filter((e) => e.role === 'qualifier').map((e) => e.text!);
  if (
    html
      ? conditions.length ||
        new Set(headers.map((e) => panelQuantity(e.text!)).filter(Boolean)).size !== 5 ||
        !headers.some((e) => /^dimensions:?$/i.test(e.text!)) ||
        !headers.some((e) => /^weight:?$/i.test(e.text!))
      : !passages.some((e) => e.role === 'context' && moduleTitle(e.text!)) ||
        conditions.length !== 1 ||
        !/^electrical (?:characteristics|specifications)$/i.test(conditions[0]!)
  )
    return;
  const quantity = html ? panelQuantity(label) : nameplateQuantity(label);
  const weight = html && /^weight:?$/i.test(label);
  if (!quantity && !weight) return;
  const target = weight
    ? 'weight_kg'
    : quantity === 'voc'
      ? 'electrical.pv_open_circuit_voltage_v'
      : quantity === 'vmp'
        ? 'electrical.output_voltage_v'
        : quantity === 'pmax'
          ? 'electrical.rated_power_w'
          : 'electrical.output_current_a';
  const parsed = parseExactUnitValue(fact.metadata.raw_value, fact.metadata.source_unit);
  if (!parsed || parsed.unit.dimension !== canonicalEngineeringTargetDefinitions[target].dimension)
    return;
  const value = parsed.unit.toCanonical(parsed.value);
  if (!(value > 0) || !Number.isFinite(value)) return;
  const measured = assertion(
    fact,
    label,
    target,
    value,
    {
      ...(weight ? {} : { direction: 'output' as const }),
      source_conditions: [label, ...conditions],
    },
    'qualified',
    DETAILED_RATING_INTERPRETER,
  );
  return quantity === 'isc'
    ? {
        ...measured,
        review_required_reasons: [
          'Which source establishes the short-circuit test conditions? Isc is not a carrying-current rating.',
        ],
      }
    : measured;
}

/** An owned row can establish the printed temperature interval or the finite
 * set of settings. A reviewer still determines temperature point, duty, and
 * installed configuration through their separate engineering contracts. */
export function recognizeOperatingRow(fact: QualifiedFactArtifact): SemanticAssertion | undefined {
  if (!exactDocumentRow(fact, 'html') && !exactDocumentRow(fact)) return;
  const label = cleanLabel(fact);
  const raw = fact.metadata.raw_value;
  if (typeof raw !== 'string' || fact.metadata.alternative_interpretations?.length) return;
  const text = raw.trim().replace(/−/g, '-');
  const temperature = /^([+-]?\d+(?:\.\d+)?)\s*°?\s*C\s+to\s+([+-]?\d+(?:\.\d+)?)\s*°?\s*C$/i;
  if (/^operating (?:ambient )?temperature range$/i.test(label)) {
    const limits = temperature.exec(text);
    if (!limits) return;
    const [min, max] = limits.slice(1).map(Number);
    // A Celsius interval may be negative, but cannot extend below absolute zero.
    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max || min < -273.15) return;
    return assertion(
      fact,
      label,
      'thermal.operating_temperature_range_c',
      { min, max },
      { source_conditions: [label, ...(fact.metadata.conditions ?? [])] },
      'qualified',
      OPERATING_ROW_INTERPRETER,
    );
  }

  const sections = fact.metadata.conditions ?? [];
  // Inverter scope is material for a bare configurable-frequency row. Mixed
  // section, note or condition text belongs in guarded review.
  if (
    sections.length !== 1 ||
    !/^electrical specifications\s*[:–—-]\s*inverter$/i.test(sections[0]!)
  )
    return;
  const voltage = /^ac output (?:operating )?voltage options$/i.test(label);
  const frequency = /^(?:ac output )?frequency \(configurable\)$/i.test(label);
  if (!voltage && !frequency) return;
  const units = voltage ? /\s*V(?:ac)?$/i : /\s*Hz$/i;
  if (!units.test(text)) return;
  const members = text
    .replace(units, '')
    .trim()
    .split(voltage ? /\s*\/\s*/ : /\s+or\s+/i);
  if (members.length < 2 || members.some((member) => !/^\d+(?:\.\d+)?$/.test(member))) return;
  const values = members.map(Number);
  if (
    values.some((value) => !Number.isFinite(value) || value <= 0) ||
    new Set(values).size !== values.length
  )
    return;
  return assertion(
    fact,
    label,
    voltage
      ? 'electrical.ac_output_voltage_options_v'
      : 'electrical.ac_output_frequency_options_hz',
    values,
    { direction: 'output', electrical_domain: 'ac', source_conditions: [sections[0]!, label] },
    'qualified',
    OPERATING_ROW_INTERPRETER,
  );
}

export function publicationRatingContext(
  fact: QualifiedFactArtifact,
  peers: readonly QualifiedFactArtifact[],
): QualifiedFactArtifact[] {
  const page = fact.evidence?.find((item) => item.role === 'value')?.locator;
  const samePublication = (peer: QualifiedFactArtifact) =>
    peer.source_capture.digest === fact.source_capture.digest &&
    peer.document_extraction?.digest === fact.document_extraction?.digest &&
    peer.metadata.applicability.kind === fact.metadata.applicability.kind &&
    peer.metadata.applicability.value === fact.metadata.applicability.value &&
    peer.qualifier === fact.qualifier &&
    peer.qualifier_version === fact.qualifier_version;
  if (
    Object.hasOwn(batteryScalarTargets, cleanLabel(fact).toLowerCase()) ||
    batteryProtectionLabel.test(cleanLabel(fact))
  )
    return peers.filter((peer) => samePublication(peer) && batteryRoleLabel.test(cleanLabel(peer)));
  if (descriptiveBatteryLabel.test(cleanLabel(fact)))
    return peers.filter(
      (peer) =>
        samePublication(peer) &&
        (batteryRoleLabel.test(cleanLabel(peer)) || batteryTypeLabel.test(cleanLabel(peer))),
    );
  if (page?.kind !== 'pdf') return [];
  return peers.filter((peer) => {
    const peerPage = peer.evidence?.find((item) => item.role === 'value')?.locator;
    return (
      cableLabel.test(cleanLabel(peer)) &&
      exactDocumentRow(peer) &&
      samePublication(peer) &&
      peerPage?.kind === 'pdf' &&
      peerPage.page === page.page
    );
  });
}

function readOwnedBatteryScalar(
  fact: QualifiedFactArtifact,
  peers: readonly QualifiedFactArtifact[],
  protectionOnly = false,
): SemanticAssertion | undefined {
  const label = cleanLabel(fact);
  if (
    protectionOnly
      ? !batteryProtectionLabel.test(label)
      : !Object.hasOwn(batteryScalarTargets, label.toLowerCase())
  )
    return;
  const target = protectionOnly
    ? 'battery.charge_current.protection_limit_a'
    : batteryScalarTargets[label.toLowerCase()];
  const ownedUnconditional = (row: QualifiedFactArtifact) =>
    row.qualifier === 'source-product-html' &&
    exactDocumentRow(row, 'html') &&
    !row.metadata.conditions?.length &&
    !row.metadata.alternative_interpretations?.length &&
    row.evidence?.every(
      (item) =>
        !['qualifier', 'context'].includes(item.role) || isQualificationProvenance(item, row),
    );
  if (!ownedUnconditional(fact)) return;
  const roles = publicationRatingContext(fact, peers);
  if (
    !roles.length ||
    !roles.every(
      (peer) =>
        ownedUnconditional(peer) && /^battery$/i.test(String(peer.metadata.raw_value).trim()),
    )
  )
    return;
  if (target === 'battery.charging_voltage_range_v') {
    const interval =
      /^(\d+(?:\.\d+)?)\s*(?:V(?:DC)?\s*)?(?:to|[-–])\s*(\d+(?:\.\d+)?)\s*V(?:DC)?$/i.exec(
        String(fact.metadata.raw_value).trim(),
      );
    if (!interval || (fact.metadata.source_unit && !/^V(?:DC)?$/i.test(fact.metadata.source_unit)))
      return;
    const min = Number(interval[1]);
    const max = Number(interval[2]);
    return Number.isFinite(min) && Number.isFinite(max) && min > 0 && min <= max
      ? assertion(fact, label, target, { min, max }, {}, 'scalar')
      : undefined;
  }
  const amount = parseExactUnitValue(String(fact.metadata.raw_value), fact.metadata.source_unit);
  if (amount?.unit.dimension !== canonicalEngineeringTargetDefinitions[target].dimension) return;
  const value = amount.unit.toCanonical(amount.value);
  if (!Number.isFinite(value) || value <= 0) return;
  // Keep the protection threshold distinct from the continuous rating. This
  // scalar cannot carry a time delay or state-dependent BMS trip condition.
  return assertion(
    fact,
    label,
    target,
    value,
    {},
    'scalar',
    protectionOnly ? BATTERY_PROTECTION_RATING_INTERPRETER : PUBLICATION_RATING_INTERPRETER,
  );
}

export const recognizeBatteryProtectionRating = (
  fact: QualifiedFactArtifact,
  peers: readonly QualifiedFactArtifact[],
) => readOwnedBatteryScalar(fact, peers, true);

function readDescriptiveBatteryRating(
  fact: QualifiedFactArtifact,
  peers: readonly QualifiedFactArtifact[],
  projectMemberNominal = false,
): SemanticAssertion | undefined {
  const label = cleanLabel(fact);
  if (
    !descriptiveBatteryLabel.test(label) ||
    !exactDocumentRow(fact, 'html') ||
    fact.qualifier !== 'source-product-html' ||
    fact.metadata.source_unit ||
    fact.metadata.alternative_interpretations?.length
  )
    return;
  const ownedHeading = (text: string) => /^(?:voltage and capacity|current ratings)$/i.test(text);
  const owned = (row: QualifiedFactArtifact) =>
    exactDocumentRow(row, 'html') &&
    !row.metadata.alternative_interpretations?.length &&
    (row.metadata.conditions ?? []).every(ownedHeading) &&
    row.evidence?.every(
      (item) =>
        !['qualifier', 'context'].includes(item.role) ||
        isQualificationProvenance(item, row) ||
        (isSourceSemanticContext(item) &&
          item.source_reference?.digest === row.source_capture.digest &&
          !!item.text &&
          ownedHeading(item.text)),
    );
  const roles = publicationRatingContext(fact, peers);
  if (
    !owned(fact) ||
    !roles.length ||
    !roles.every(
      (row) =>
        owned(row) &&
        (batteryRoleLabel.test(cleanLabel(row)) ? /^battery$/i : explicitBatteryType).test(
          String(row.metadata.raw_value).trim(),
        ),
    )
  )
    return;
  const raw = String(fact.metadata.raw_value).trim();
  const charge =
    /^(\d+(?:\.\d+)?)\s*A recommended\s*\/\s*(\d+(?:\.\d+)?)\s*% charge-rate guidance$/i.exec(raw);
  const voltage = /^(\d+(?:\.\d+)?)\s*V system class\s*\/\s*(\d+(?:\.\d+)?)\s*V nominal$/i.exec(
    raw,
  );
  const ruleValue = /^continuous charge current$/i.test(label) ? charge?.[1] : voltage?.[2];
  const target = /^continuous charge current$/i.test(label)
    ? 'electrical.charge_current_a'
    : 'electrical.nominal_voltage_v';
  const value = Number(ruleValue);
  if (!Number.isFinite(value) || value <= 0) return;
  // A closed, same-product battery nameplate can state the system class and
  // the member's nominal voltage together. Neither number states a loaded
  // terminal range, a charge setpoint or an environmental condition.
  if (projectMemberNominal && target === 'electrical.nominal_voltage_v' && voltage) {
    const systemClass = Number(voltage[1]);
    if (!Number.isFinite(systemClass) || systemClass <= 0) return;
    return assertion(
      fact,
      label,
      target,
      value,
      { product_role: 'battery', rating_basis: 'nominal' },
      'scalar',
      BATTERY_SYSTEM_NOMINAL_INTERPRETER,
    );
  }
  return assertion(
    fact,
    label,
    target,
    value,
    {
      product_role: 'battery',
      ...(target === 'electrical.nominal_voltage_v' ? { rating_basis: 'nominal' as const } : {}),
      source_conditions: [raw, ...(fact.metadata.conditions ?? [])].sort(),
    },
    'qualified',
  );
}

export function recognizeBatterySystemNominal(
  fact: QualifiedFactArtifact,
  peers: readonly QualifiedFactArtifact[],
): SemanticAssertion | undefined {
  if (!/^nominal voltage$/i.test(cleanLabel(fact))) return;
  const result = readDescriptiveBatteryRating(fact, peers, true);
  return result?.rule.interpreter === BATTERY_SYSTEM_NOMINAL_INTERPRETER ? result : undefined;
}

/** A literal local rating can survive unresolved document context. The
 * source_rating entry is descriptive, carries the hold, and never populates an
 * executable profile, operating envelope, scalar or protection field. */
export function recognizePublicationRating(
  fact: QualifiedFactArtifact,
  peers: readonly QualifiedFactArtifact[],
): SemanticAssertion | undefined {
  const battery = readOwnedBatteryScalar(fact, peers);
  if (battery) return battery;
  const descriptive = readDescriptiveBatteryRating(fact, peers);
  if (descriptive) return descriptive;
  if (!exactDocumentRow(fact)) return;
  const { metadata } = fact;
  const label = cleanLabel(fact);
  const valueText = String(metadata.raw_value).trim();
  const context = (fact.evidence ?? []).filter(
    (item) =>
      ['qualifier', 'context'].includes(item.role) && !isQualificationProvenance(item, fact),
  );
  const sourceConditions = [
    label,
    ...(metadata.conditions ?? []),
    ...context.flatMap((item) => (item.text?.trim() ? [item.text.trim()] : [])),
  ];
  const alternatives = metadata.alternative_interpretations ?? [];
  const ownDocumentContext = context.every(
    (item) =>
      item.context?.producer === 'document-qualification' &&
      item.source_reference &&
      [fact.source_capture.digest, fact.document_extraction?.digest].includes(
        item.source_reference.digest,
      ),
  );
  let target: string;
  let value: number | { min: number; max: number } | undefined;
  let scope: SourceRatingQualifiers = {};
  const contact = positionedContactService(fact, label);
  const partial =
    /^(?:pdf-source-layout|pdf-vector-grid)\.v1$/.test(fact.qualifier ?? '') &&
    /^(?:1\.0\.0|1\.1\.0|2\.0\.0)\+pdf-partial-context\.v1$/.test(fact.qualifier_version ?? '') &&
    alternatives.every((reason) => reason === unassignedPage) &&
    ownDocumentContext &&
    context.some(
      (item) =>
        item.note === partialNote &&
        item.context?.kind === 'unresolved' &&
        item.source_reference?.digest === fact.document_extraction?.digest,
    );
  if (
    contact &&
    !alternatives.length &&
    ownDocumentContext &&
    context.every(isSourceSemanticContext) &&
    context.some((item) =>
      /^reducing cable sizes will reduce current ratings\.?$/i.test(item.text ?? ''),
    )
  ) {
    const cable = publicationRatingContext(fact, peers);
    if (cable.length !== 1) return;
    const current = /^([\d.]+)\s*A\s*DC$/i.exec(valueText);
    if (!current) return;
    sourceConditions.push(`${cleanLabel(cable[0])} ${cable[0].metadata.raw_value}`);
    target = 'switch.contact_current_a';
    value = Number(current[1]);
    scope =
      contact.duration_s !== undefined
        ? {
            electrical_domain: 'dc',
            duration: `${contact.duration_s} s`,
          }
        : { electrical_domain: 'dc', rating_basis: 'continuous' };
  } else if (partial) {
    sourceConditions.push(valueText, partialNote, ...alternatives);
    if (alternatives.length) sourceConditions.push('Adjacent page text has unassigned scope.');
    const row =
      fact.qualifier_version?.startsWith('1.1.0+') && /^output frequency$/i.test(label)
        ? publishedDefaultOutputFrequency(valueText)
        : partialRating(label, valueText, metadata.source_unit);
    if (!row) return;
    ({ target, value, scope } = row);
  } else if (
    fact.qualifier === 'pdf-source-layout.v1' &&
    fact.qualifier_version === '2.0.0' &&
    alternatives.length === 1 &&
    alternatives[0] === noteScope &&
    ownDocumentContext
  ) {
    sourceConditions.push(noteScope);
    const range = /^(\d+(?:\.\d+)?)\s*~\s*(\d+(?:\.\d+)?)\s*(Vdc|V)$/i.exec(valueText);
    if (
      /^voltage range note\.\d+$/i.test(label) &&
      range?.[3].toLowerCase() === 'vdc' &&
      context.some((item) =>
        /derating may be needed under low input voltage/i.test(item.text ?? ''),
      )
    ) {
      target = 'electrical.input_voltage_v';
      value = { min: Number(range[1]), max: Number(range[2]) };
      scope = { direction: 'input', electrical_domain: 'dc' };
    } else if (
      /^voltage adj\. range$/i.test(label) &&
      range &&
      context.some((item) => /^output$/i.test(item.text ?? ''))
    ) {
      target = 'electrical.output_voltage_v';
      value = { min: Number(range[1]), max: Number(range[2]) };
      scope = { direction: 'output' };
    } else if (/^efficiency \(typ\.\)$/i.test(label)) {
      target = 'efficiency_fraction';
      value = percent(valueText);
    } else {
      return;
    }
  } else {
    return;
  }
  if (
    value === undefined ||
    (typeof value === 'number'
      ? !Number.isFinite(value) || value <= 0
      : !Number.isFinite(value.min) || !Number.isFinite(value.max) || value.min > value.max)
  )
    return;
  return assertion(
    fact,
    label,
    target,
    value,
    {
      ...scope,
      source_conditions: [...new Set(sourceConditions)].sort(),
    },
    'qualified',
  );
}

function publishedDefaultOutputFrequency(raw: string) {
  const source =
    /^(\d+(?:\.\d+)?)\s*Hz\s*\/\s*(\d+(?:\.\d+)?)\s*Hz\s*±\s*(\d+(?:\.\d+)?)\s*Hz\s*\(Default\s*(\d+(?:\.\d+)?)\s*Hz\s*±\s*(\d+(?:\.\d+)?)\s*Hz\)$/i.exec(
      raw,
    );
  if (!source) return;
  const [first, second, tolerance, nominal, defaultTolerance] = source.slice(1).map(Number);
  if (
    ![first, second, tolerance, nominal, defaultTolerance].every(Number.isFinite) ||
    first === second ||
    ![first, second].includes(nominal) ||
    defaultTolerance !== tolerance ||
    Math.min(first, second) <= tolerance
  )
    return;
  // Keep the actual printed default's band. Two selectable frequencies do not
  // establish continuous service through the interval between them.
  return {
    target: 'electrical.frequency_hz',
    value: { min: nominal - tolerance, max: nominal + tolerance },
    scope: { direction: 'output', electrical_domain: 'ac' } satisfies SourceRatingQualifiers,
  };
}

function assertion(
  fact: QualifiedFactArtifact,
  label: string,
  target: string,
  value: JsonValue,
  qualifiers: SourceRatingQualifiers,
  projection: SemanticAssertion['projection'],
  interpreter = PUBLICATION_RATING_INTERPRETER,
): SemanticAssertion {
  // Protection observations live in the qualified vocabulary. They cannot
  // be introduced as scalar electrical limits just to reuse unit lookup.
  const { dimension, unit } =
    target === 'protection.nominal_current' ||
    target === 'protection.voltage_rating' ||
    target === 'protection.breaking_capacity'
      ? qualifiedEngineeringProperties.find(
          (row) => row.id === target && row.protection_observation,
        )!
      : canonicalEngineeringTargetDefinitions[target];
  const rule = {
    id: `publication-rating.${target}`,
    label_pattern: label,
    concept: target,
    target,
    dimension,
    unit,
    projection,
    rationale:
      interpreter === ENGINEERING_RATING_INTERPRETER || interpreter === DETAILED_RATING_INTERPRETER
        ? 'Preserve the printed rating, scope and notes for ordinary engineering review.'
        : interpreter === OPERATING_ROW_INTERPRETER
          ? 'Retain the exact operating interval or discrete settings for scoped engineering review.'
          : projection === 'scalar'
            ? 'The exact publication independently identifies the product as a battery and states the unconditional quantity.'
            : 'Preserve the literal local rating with its named basis and unresolved source scope.',
    revision: 1,
  } as const;
  return {
    concept: target,
    target,
    rule: {
      id: rule.id,
      revision: rule.revision,
      interpreter,
      digest: artifactDigest({ rule, interpreter }),
      definition: rule,
    },
    source_fact_id: fact.id,
    source_fact_digest: artifactDigest(fact),
    normalized_unit: unit,
    normalized_value: value,
    qualifiers,
    projection,
    review_required_reasons: [],
  };
}

const percent = (text: string) => {
  const matched = /^(\d+(?:\.\d+)?)\s*%$/.exec(text);
  if (matched && Number(matched[1]) <= 100) return Number(matched[1]) / 100;
};

function partialRating(label: string, valueText: string, sourceUnit: string | undefined) {
  const amount = (dimension: string, text = valueText) => {
    const parsed = parseExactUnitValue(text, sourceUnit);
    if (parsed?.unit.dimension === dimension) return parsed.unit.toCanonical(parsed.value);
  };
  const rating = (target: string, value: number | undefined, scope: SourceRatingQualifiers) => ({
    target,
    value,
    scope,
  });
  switch (label.toLowerCase()) {
    case 'continuous output power':
      return rating('electrical.apparent_power_va', amount('apparent_power'), {
        direction: 'output',
        rating_basis: 'continuous',
      });
    case 'maximum continuous dc input current':
      return rating('electrical.input_current_a', amount('current'), {
        direction: 'input',
        electrical_domain: 'dc',
        rating_basis: 'maximum',
      });
    case 'continuous ac output current':
      return rating('electrical.output_current_a', amount('current'), {
        direction: 'output',
        electrical_domain: 'ac',
        rating_basis: 'continuous',
      });
    case 'rated continuous ac input current':
      return rating(
        'electrical.input_current_a',
        amount('current', valueText.replace(/,\s*AC$/i, '')),
        {
          direction: 'input',
          electrical_domain: 'ac',
          rating_basis: 'continuous',
        },
      );
    case 'inverter efficiency (peak)':
      return rating('efficiency_fraction', percent(valueText), { rating_basis: 'peak' });
    case 'transfer relay type and capacity':
      if (!/^(?:SPDT|DPDT),\s*/i.test(valueText)) return;
      return rating(
        'electrical.transfer_current_a',
        amount('current', valueText.replace(/^[^,]+,\s*/, '')),
        {},
      );
    case 'weight':
    case 'weights':
    case 'weight:':
    case 'weights:':
      return rating('weight_kg', compatiblePrintedMass(valueText, sourceUnit), {});
    default:
      return;
  }
}

function compatiblePrintedMass(value: string, unit: string | undefined) {
  const pair = /^(\d+(?:\.\d+)?)\s*kg\s*\/\s*(\d+(?:\.\d+)?)\s*lbs?\.?$/i.exec(value);
  if (unit || !pair) return;
  const metric = Number(pair[1]);
  const imperial = parseExactUnitValue(pair[2] + ' lb');
  const kilograms = imperial?.unit.toCanonical(imperial.value);
  if (!metric || !kilograms) return;
  // A dual presentation can print different rounded precisions. Use only the
  // primary metric literal and retain the imperial spelling as evidence when
  // their last-digit rounding intervals overlap in the same unit.
  const halfStep = (literal: string) => 0.5 * 10 ** -(literal.split('.')[1]?.length ?? 0);
  const kgHalfStep = halfStep(pair[1]);
  const lbHalfStep = imperial!.unit.toCanonical(halfStep(pair[2]));
  return Math.abs(metric - kilograms) <= kgHalfStep + lbHalfStep ? metric : undefined;
}
