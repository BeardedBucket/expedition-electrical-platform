import type { SourceGroundedFact } from '@expedition/engineering-core/source-grounded-draft';
import type { QualifiedFactArtifact } from './production-contracts.js';
import {
  PDF_ENGINEERING_RATING_MATRIX,
  PDF_RATING_SCHEDULE,
  PDF_SHARED_RATING_REVIEW,
} from './pdf-layout-qualification.js';
import { parseExactUnitValue } from './units.js';

type Conditions = SourceGroundedFact['conditions'];
type RatingValue = number | { min: number; max: number };
export interface EngineeringRatingMeaning {
  target: string;
  quantity: string;
  value: RatingValue;
  unit: 'A' | 'V' | 'W' | 'Hz' | 'degC';
  direction?: 'input' | 'output';
  domain?: 'ac' | 'dc';
  mode: 'all' | 'inversion';
  basis: 'continuous' | 'operating' | 'absolute';
  maximum?: true;
  nominal?: number;
  conditions: Conditions;
  review?:
    | 'shared_model_cell'
    | 'charging_output'
    | 'battery_terminal'
    | 'battery_discharge_terminal'
    | 'ambient_point';
}

const amount = (text: string, dimension: string) => {
  const parsed = parseExactUnitValue(text);
  if (parsed?.unit.dimension !== dimension) return undefined;
  const n = parsed.unit.toCanonical(parsed.value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

const dcRange = (text: string) => {
  const parts = /^(\d+(?:\.\d+)?)\s*[-–−]\s*(\d+(?:\.\d+)?)\s*V\s*DC$/i.exec(text);
  if (!parts) return undefined;
  const min = Number(parts[1]),
    max = Number(parts[2]);
  return Number.isFinite(min) && Number.isFinite(max) && min > 0 && min <= max
    ? { min, max }
    : undefined;
};

export function tolerance(text: string, unit: 'VAC' | 'Hz') {
  const parts = /^(\d+(?:\.\d+)?)\s*(VAC|Hz)\s*±\s*(\d+(?:\.\d+)?)\s*%$/i.exec(text);
  if (!parts || parts[2]!.toLowerCase() !== unit.toLowerCase()) return undefined;
  const nominal = Number(parts[1]),
    percent = Number(parts[3]);
  if (!Number.isFinite(nominal) || nominal <= 0 || percent >= 100) return undefined;
  // The percentage is a published tolerance, not a rounding allowance. Both
  // endpoints retain the declared nominal, with no absolute voltage inferred.
  const value = {
    min: (nominal * 100 - nominal * percent) / 100,
    max: (nominal * 100 + nominal * percent) / 100,
  };
  return Number.isFinite(value.max) ? { nominal, value } : undefined;
}

function inverterMatrixRating(
  fact: QualifiedFactArtifact,
  label: string,
  text: string,
): EngineeringRatingMeaning | undefined {
  const schedule = fact.qualifier_version === PDF_RATING_SCHEDULE;
  if (!schedule && fact.qualifier_version !== '1.0.0') return;
  const [section, functionHeading, ...notes] = fact.metadata.conditions ?? [];
  if (
    !functionHeading ||
    !(schedule ? /^dc[-–/]ac power inverter$/i : /^dc\s*(?:to|[-–/])\s*ac\s+inverter$/i).test(
      functionHeading,
    )
  )
    return;
  const domain = /^input$/i.test(section ?? '')
    ? 'dc'
    : /^output$/i.test(section ?? '')
      ? 'ac'
      : undefined;
  if (!domain) return;
  const shared =
    fact.metadata.alternative_interpretations?.length === 1 &&
    fact.metadata.alternative_interpretations[0] === PDF_SHARED_RATING_REVIEW;
  if (
    (!shared && fact.metadata.applicability.kind !== 'exact_product') ||
    (shared && (domain !== 'ac' || fact.metadata.applicability.kind !== 'unresolved'))
  )
    return;
  let ambient: number | undefined;
  let powerFactor: number | undefined;
  for (const printed of notes) {
    const note = printed.replace(/^\d+\.\s*/, '').trim();
    const temperature =
      /^all specifications (?:given )?above are at (?:an? )?ambient temperature of ([+-]?(?:\d+(?:\.\d+)?))\s*°\s*C(?:\s*\/\s*([+-]?\d+(?:\.\d+)?)\s*°\s*F)?\.?$/i.exec(
        note,
      );
    if (temperature) {
      const c = Number(temperature[1]);
      if (
        ambient !== undefined ||
        !Number.isFinite(c) ||
        c < -273.15 ||
        (temperature[2] !== undefined && Number(temperature[2]) !== (c * 9) / 5 + 32)
      )
        return;
      ambient = c;
      continue;
    }
    const power =
      /^all power ratings are specified for (?:a )?resistive load at power factor\s*=\s*(\d+(?:\.\d+)?)\.?$/i.exec(
        note,
      );
    if (power) {
      const factor = Number(power[1]);
      if (powerFactor !== undefined || factor <= 0 || factor > 1) return;
      powerFactor = factor;
      continue;
    }
    if (!/^specifications are subject to change without notice\.?$/i.test(note)) return;
  }
  if (ambient === undefined) return;
  const conditions: Conditions = [{ key: 'ambient_temperature_c', value: ambient, unit: 'degC' }];
  const base: Pick<
    EngineeringRatingMeaning,
    'mode' | 'domain' | 'conditions' | 'direction' | 'review'
  > = {
    mode: 'inversion' as const,
    domain,
    conditions,
    direction: domain === 'dc' ? ('input' as const) : ('output' as const),
    ...(shared ? { review: 'shared_model_cell' as const } : {}),
  };
  if (domain === 'dc' && label === 'dc input voltage range') {
    const value = dcRange(text);
    return (
      value && {
        ...base,
        target: 'electrical.input_voltage_v',
        value,
        unit: 'V',
        quantity: 'input_voltage_range',
        basis: 'operating',
      }
    );
  }
  if (domain === 'dc' && /^(?:maximum|max\.?) (?:dc )?input current$/.test(label)) {
    const value = amount(text, 'current');
    return value === undefined
      ? undefined
      : {
          ...base,
          target: 'electrical.input_current_a',
          value,
          unit: 'A',
          quantity: 'input_current_max',
          basis: 'absolute',
          maximum: true,
        };
  }
  if (domain !== 'ac') return;
  if (/^(?:ac )?output voltage$/.test(label)) {
    const value = tolerance(text, 'VAC');
    return (
      value && {
        ...base,
        ...value,
        target: 'electrical.output_voltage_v',
        unit: 'V',
        quantity: 'output_voltage_tolerance_range',
        basis: 'operating',
      }
    );
  }
  if (/^(?:ac )?output frequency$/.test(label)) {
    const band = tolerance(text, 'Hz');
    return (
      band && {
        ...base,
        value: band.value,
        target: 'electrical.frequency_hz',
        unit: 'Hz',
        quantity: 'output_frequency_range',
        basis: 'operating',
      }
    );
  }
  if (/^(?:maximum|max\.?) (?:ac )?output current$/.test(label)) {
    const value = amount(text, 'current');
    return value === undefined
      ? undefined
      : {
          ...base,
          target: 'electrical.output_current_a',
          value,
          unit: 'A',
          quantity: 'output_current_max',
          basis: 'operating',
          maximum: true,
        };
  }
  const watts =
    /^continuous (?:ac )?output power(?:\s*\(at power factor\s*=\s*(\d+(?:\.\d+)?)\))?$/.exec(
      label,
    );
  if (!watts || powerFactor === undefined || (watts[1] && Number(watts[1]) !== powerFactor)) return;
  const value = amount(text, 'power');
  if (value === undefined) return;
  return {
    ...base,
    target: 'electrical.output_power_w',
    value,
    unit: 'W',
    quantity: 'output_power',
    basis: 'continuous',
    conditions: [
      ...conditions,
      { key: 'power_factor', value: powerFactor, unit: 'fraction' },
      { key: 'load_kind', value: 'resistive', unit: 'text' },
    ],
  };
}

/** One interpretation supplies proposals and guarded authored facts. Only a
 * reviewer owns unresolved role, port, measurement point or shared-cell scope. */
export function engineeringRatingMeaning(
  fact: QualifiedFactArtifact,
): EngineeringRatingMeaning | undefined {
  const { metadata, document_extraction } = fact;
  if (
    !document_extraction ||
    fact.human_source ||
    metadata.derivation ||
    metadata.derived_value !== undefined ||
    metadata.duration !== undefined ||
    metadata.source_unit !== undefined ||
    metadata.revision_context !== undefined ||
    typeof metadata.raw_value !== 'string'
  )
    return;
  const valueLocator = fact.evidence?.find(
    (entry) =>
      entry.role === 'value' && entry.source_reference?.digest === fact.source_capture.digest,
  )?.locator;
  if (!valueLocator?.path) return;
  const label = metadata.source_label?.trim().toLowerCase().replace(/\s+/g, ' ') ?? '';
  const raw = metadata.raw_value.trim();
  if (fact.qualifier === PDF_ENGINEERING_RATING_MATRIX && valueLocator.kind === 'pdf')
    return inverterMatrixRating(fact, label, raw);
  if (
    fact.qualifier_version === PDF_RATING_SCHEDULE &&
    valueLocator.kind === 'pdf' &&
    !metadata.alternative_interpretations?.length &&
    metadata.applicability.kind === 'exact_product' &&
    fact.qualification_state === 'structurally_supported'
  )
    return inverterMatrixRating(fact, label, raw);
  if (
    metadata.alternative_interpretations?.length ||
    !['exact_product', 'exact_mpn_or_sku', 'exact_sku'].includes(metadata.applicability.kind) ||
    !['exact', 'structurally_supported'].includes(fact.qualification_state ?? '') ||
    valueLocator.kind !== 'html'
  )
    return;
  if (label === 'continuous rating' && !metadata.conditions?.length) {
    const value = amount(raw, 'current');
    return value === undefined
      ? undefined
      : {
          target: 'electrical.continuous_current_a',
          quantity: 'charge_current',
          value,
          unit: 'A',
          mode: 'all',
          basis: 'continuous',
          conditions: [],
          domain: 'dc',
          direction: 'output',
          review: 'charging_output',
        };
  }
  if (label === 'battery operating voltage range') {
    const value = dcRange(raw);
    return (
      value && {
        target: 'electrical.connected_battery_voltage_range_v',
        quantity: 'battery_operating_voltage_range',
        value,
        unit: 'V',
        domain: 'dc',
        mode: 'all',
        basis: 'operating',
        conditions: [],
        direction: 'output',
        review: 'battery_terminal',
      }
    );
  }
}
