import type {
  EngineeringCoefficient,
  PvReference,
  PvQuantity,
} from '@expedition/engineering-core/engineering-profile';
import type { QualifiedFactArtifact } from './production-contracts.js';
import { PDF_PV_SCOPE } from './pdf-module-schedule.js';

export const PV_LIMITS_COMPOSITION_REVISION = 'production-pv-profile.v2';
export const PV_PHYSICAL_COMPOSITION_REVISION = 'production-pv-physical-limits.v1';
export const PV_MEASUREMENT_CONTEXT_REVISION = 'production-pv-measurement-context.v1';
export const PV_COEFFICIENT_OBSERVATION_REVISION = 'production-pv-coefficient-observation.v1';
export const PV_POWER_COEFFICIENT_OBSERVATION_REVISION = 'production-pv-power-coefficient.v1';
const number = '[+-]?\\d+(?:\\.\\d+)?';
const degreeC = '(?:°\\s*c|degc)';
const temperatureDomain = new RegExp(
  `^(?:valid (?:for|over|from)|(?:coefficient )?validity(?: range)?\\s*:?)\\s*(?:(?:cell|module) temperatures?\\s*)?(${number})\\s*(?:${degreeC})?\\s*(?:to|–|—)\\s*(${number})\\s*${degreeC}(?:\\s+(?:cell|module)(?: temperature)?)?$`,
  'i',
);
const quantityName =
  '(voc|vmp|isc|imp|pmax|open[- ]circuit voltage|short[- ]circuit current|maximum power(?: point (?:voltage|current))?)';
const coefficientLabel = new RegExp(
  `^(?:temperature coefficient (?:of|for) ${quantityName}|${quantityName} temperature coefficient)$`,
  'i',
);
const uncertaintyLabel = new RegExp(
  `^(?:(?:relative )?measurement uncertainty (?:of|for) ${quantityName}|${quantityName} (?:relative )?measurement uncertainty)$`,
  'i',
);
const toleranceLabel = new RegExp(
  `^(?:measurement tolerance (?:of|for|on) ${quantityName}|${quantityName} measurement tolerance)$`,
  'i',
);
const domainLabel = new RegExp(
  `^(?:cell temperature (?:validity )?range for ${quantityName} coefficient|${quantityName} (?:temperature )?coefficient (?:cell temperature )?validity range)$`,
  'i',
);
const coefficientValue = new RegExp(
  `^(${number})\\s*(%|percent|fraction|v|a|w)\\s*(?:/|per)\\s*(k|${degreeC})$`,
  'i',
);

const symbols: Readonly<Record<string, PvQuantity>> = {
  voc: 'voc',
  vmp: 'vmp',
  isc: 'isc',
  imp: 'imp',
  pmax: 'pmax',
  'open circuit voltage': 'voc',
  'short circuit current': 'isc',
  'maximum power point voltage': 'vmp',
  'maximum power point current': 'imp',
  'maximum power': 'pmax',
};

export function readPvCoefficientDomain(
  fact: QualifiedFactArtifact,
  label: string,
  conditions: readonly string[],
  exactScope: boolean,
) {
  const named = domainLabel.exec(label);
  if (!named) return;
  const printed = named[1] ?? named[2];
  const quantity = printed && symbols[printed.toLowerCase().replaceAll('-', ' ')];
  if (!quantity) return;
  const key = `coefficients.${quantity}`;
  const text = String(fact.metadata.raw_value).trim().replaceAll('−', '-');
  const pattern = new RegExp(
    `^(?:from )?(${number})\\s*(?:${degreeC})?\\s*(?:to|–|—)\\s*(${number})\\s*${degreeC}(?:\\s+(?:cell|module)(?: temperature)?)?$`,
    'i',
  );
  const match = pattern.exec(text);
  const [min, max] = [Number(match?.[1]), Number(match?.[2])];
  const context =
    exactScope &&
    !fact.metadata.source_unit &&
    !fact.metadata.alternative_interpretations?.length &&
    conditions.every((item) =>
      /^(?:(?:pv )?(?:electrical|temperature|thermal) (?:characteristics|specifications))$/i.test(
        item,
      ),
    ) &&
    (/\bcell temperature\b/i.test(label) || /\b(?:cell|module)\b/i.test(text)) &&
    Number.isFinite(min) &&
    Number.isFinite(max) &&
    min < max
      ? `valid over ${min} to ${max} °C cell temperature`
      : undefined;
  return { key, context };
}

export const pvReferenceMembers: Record<
  PvQuantity,
  'voc_v' | 'vmp_v' | 'isc_a' | 'imp_a' | 'pmax_w'
> = {
  voc: 'voc_v',
  vmp: 'vmp_v',
  isc: 'isc_a',
  imp: 'imp_a',
  pmax: 'pmax_w',
};

export type PvSupplement = { key: string; quantity: PvQuantity; value: number } & (
  | {
      supplement: 'coefficient';
      unit: EngineeringCoefficient['unit'];
      cell_domain_c?: { min: number; max: number };
    }
  | { supplement: 'uncertainty' }
);

const physicalLimits = [
  ['max_system_v', 'V', /^(?:maximum|max) (?:pv module |module )?system voltage$/i],
  ['max_series_fuse_a', 'A', /^(?:maximum|max) (?:module )?series fuse(?: rating)?$/i],
  ['max_reverse_current_a', 'A', /^(?:maximum|max) (?:pv module |module )reverse current$/i],
  ['max_reverse_withstand_a2s', 'A2s', /^(?:pv module |module )reverse current withstand$/i],
  [
    'maximum_series_modules',
    'count',
    /^(?:maximum|max) (?:number of )?(?:pv )?modules (?:in series|per string)$/i,
  ],
  [
    'maximum_parallel_strings',
    'count',
    /^(?:maximum|max) (?:number of )?parallel (?:pv )?strings$/i,
  ],
] as const satisfies readonly (readonly [keyof PvReference, string, RegExp])[];

export const isPvPhysicalMember = (key: string) =>
  physicalLimits.some(([target]) => key === target);

export type PvPhysicalLimit = {
  key: (typeof physicalLimits)[number][0];
  unit: (typeof physicalLimits)[number][1];
  physical_limit: number;
};

export function readPvPhysicalLimit(
  fact: QualifiedFactArtifact,
  label: string,
  conditions: readonly string[],
  exactScope: boolean,
): { key: string; observation?: PvPhysicalLimit; reason?: string } | undefined {
  const definition = physicalLimits.find(([, , meaning]) => meaning.test(label));
  if (!definition) return;
  const [key, unit] = definition;
  const match =
    /^(\d+(?:\.\d+)?)\s*([VA](?:DC)?|A(?:2|²)\s*[·⋅]?\s*s|modules?|strings?|count)?$/i.exec(
      String(fact.metadata.raw_value).trim(),
    );
  const sourceUnit = (value: string | undefined) =>
    value
      ?.toLowerCase()
      .replace(/[\s·⋅]/g, '')
      .replace('²', '2')
      .replace(/dc$/, '');
  const rawUnit = sourceUnit(match?.[2]);
  const statedUnit = sourceUnit(fact.metadata.source_unit);
  const acceptedUnit =
    unit === 'count'
      ? key === 'maximum_series_modules'
        ? /^(?:count|modules?)$/
        : /^(?:count|strings?)$/
      : new RegExp(`^${unit.toLowerCase()}$`);
  const value = Number(match?.[1]);
  if (
    !exactScope ||
    fact.metadata.alternative_interpretations?.length ||
    conditions.some(
      (text) =>
        !/^(?:(?:pv )?module (?:specifications|ratings)|(?:electrical|maximum) ratings)$/i.test(
          text,
        ),
    ) ||
    !Number.isFinite(value) ||
    value <= 0 ||
    (rawUnit && !acceptedUnit.test(rawUnit)) ||
    (statedUnit && !acceptedUnit.test(statedUnit)) ||
    (unit === 'count' ? !Number.isSafeInteger(value) : !(rawUnit || statedUnit))
  )
    return { key, reason: 'The physical module limit needs exact product and unit scope.' };
  return { key, observation: { key, unit, physical_limit: value } };
}

/** The scope and validity are source-owned. A module operating-temperature
 * range, an STC definition or Pmax coefficient provides no other coefficient
 * domain. Inverse degrees Celsius has the same increment as inverse kelvin.
 */
export function readPvSupplement(
  fact: QualifiedFactArtifact,
  label: string,
  conditions: readonly string[],
  exactScope: boolean,
  extendedUncertainty = false,
  retainWithoutDomain = false,
): { key: string; observation?: PvSupplement; reason?: string } | undefined {
  const coefficient = coefficientLabel.exec(label);
  const tolerance = extendedUncertainty ? toleranceLabel.exec(label) : null;
  const uncertainty = uncertaintyLabel.exec(label) ?? tolerance;
  const match = coefficient ?? uncertainty;
  if (!match) return undefined;
  const quantity = symbols[(match[1] ?? match[2]).toLowerCase().replaceAll('-', ' ')];
  if (!quantity) return undefined;
  const key = `${coefficient ? 'coefficients' : 'uncertainty_fraction'}.${quantity}`;
  if (!exactScope || fact.metadata.alternative_interpretations?.length)
    return { key, reason: 'An exact model-owned PV measurement row is required.' };

  const descriptiveHeading =
    /^(?:(?:pv )?(?:electrical|temperature|thermal) (?:characteristics|specifications)|measurement uncertainty)$/i;
  const sourceConditions = conditions.filter((text) => !descriptiveHeading.test(text.trim()));
  const raw = String(fact.metadata.raw_value).trim().replaceAll('−', '-');
  if (!coefficient) {
    const measurement = /^±?\s*(\d+(?:\.\d+)?)\s*(%|fraction)$/i.exec(raw);
    const value = Number(measurement?.[1]) / (measurement?.[2] === '%' ? 100 : 1);
    if (
      !measurement ||
      (tolerance && !raw.startsWith('±')) ||
      !Number.isFinite(value) ||
      value >= 1 ||
      sourceConditions.length ||
      (fact.metadata.source_unit &&
        fact.metadata.source_unit.toLowerCase() !== measurement[2].toLowerCase())
    )
      return { key, reason: 'A bounded, unit-bearing measurement uncertainty is required.' };
    return { key, observation: { key, supplement: 'uncertainty', quantity, value } };
  }

  // Only a source-owned temperature-coefficient table can disambiguate
  // the compact "(%/C)" unit. Celsius and kelvin differences have the
  // same magnitude. Do not infer a reference point or a validity domain.
  const thermallyScoped =
    fact.qualifier_version === PDF_PV_SCOPE &&
    conditions.some((c) => /^thermal characteristics$/i.test(c));
  const coefficientText = thermallyScoped
    ? raw.replace(/^([+-]?)\s*(\d+(?:\.\d+)?)\s*\(%\/C\)$/i, '$1$2 %/°C')
    : raw;
  const [valueText, ...qualifiers] = coefficientText.split(/\s*;\s*|\s*\((?=valid)/i);
  const valueMatch = coefficientValue.exec(valueText.trim());
  const sourceUnit = valueMatch?.[2].toLowerCase();
  const expectedAbsolute =
    quantity === 'voc' || quantity === 'vmp'
      ? 'v'
      : quantity === 'isc' || quantity === 'imp'
        ? 'a'
        : 'w';
  const unit =
    sourceUnit === '%' || sourceUnit === 'percent'
      ? 'percent/K'
      : sourceUnit === 'fraction'
        ? 'fraction/K'
        : sourceUnit === expectedAbsolute
          ? (`${expectedAbsolute.toUpperCase()}/K` as 'V/K' | 'A/K' | 'W/K')
          : undefined;
  const value = Number(valueMatch?.[1]);
  const rawUnit = (text: string) =>
    text
      .toLowerCase()
      .replaceAll(/\s+/g, '')
      .replace('percent', '%')
      .replace('per', '/')
      .replace(/(?:°c|degc)$/, 'k');
  if (
    !unit ||
    !Number.isFinite(value) ||
    (fact.metadata.source_unit && rawUnit(fact.metadata.source_unit) !== rawUnit(unit))
  )
    return { key, reason: 'The coefficient has no explicit quantity-compatible unit.' };
  const domains = [...sourceConditions, ...qualifiers].map((text) =>
    temperatureDomain.exec(text.trim().replaceAll('−', '-').replace(/\)$/, '')),
  );
  if (retainWithoutDomain && !domains.length)
    return { key, observation: { key, supplement: 'coefficient', quantity, value, unit } };
  const min = Number(domains[0]?.[1]);
  const max = Number(domains[0]?.[2]);
  if (
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    min >= max ||
    !domains.every((range) => range && Number(range[1]) === min && Number(range[2]) === max) ||
    ![...sourceConditions, ...qualifiers].every((text) => /\b(?:cell|module)\b/i.test(text))
  )
    return {
      key,
      reason: 'The coefficient needs a matching, explicitly cell-scoped validity domain.',
    };
  return {
    key,
    observation: {
      key,
      supplement: 'coefficient',
      quantity,
      value,
      unit,
      cell_domain_c: { min, max },
    },
  };
}
