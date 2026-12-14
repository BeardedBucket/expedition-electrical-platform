import type {
  EngineeringCoefficient,
  PvQuantity,
} from '@expedition/engineering-core/engineering-profile';
import type { QualifiedFactArtifact } from './production-contracts.js';

export const PV_LIMITS_COMPOSITION_REVISION = 'production-pv-profile.v2';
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
      cell_domain_c: { min: number; max: number };
    }
  | { supplement: 'uncertainty' }
);

/** The scope and validity are source-owned. A module operating-temperature
 * range, an STC definition or Pmax coefficient provides no other coefficient
 * domain. Inverse degrees Celsius has the same increment as inverse kelvin.
 */
export function readPvSupplement(
  fact: QualifiedFactArtifact,
  label: string,
  conditions: readonly string[],
  exactScope: boolean,
): { key: string; observation?: PvSupplement; reason?: string } | undefined {
  const coefficient = coefficientLabel.exec(label);
  const uncertainty = uncertaintyLabel.exec(label);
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
      !Number.isFinite(value) ||
      value >= 1 ||
      sourceConditions.length ||
      (fact.metadata.source_unit &&
        fact.metadata.source_unit.toLowerCase() !== measurement[2].toLowerCase())
    )
      return { key, reason: 'A bounded, unit-bearing measurement uncertainty is required.' };
    return { key, observation: { key, supplement: 'uncertainty', quantity, value } };
  }

  const [valueText, ...qualifiers] = raw.split(/\s*;\s*|\s*\((?=valid)/i);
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
