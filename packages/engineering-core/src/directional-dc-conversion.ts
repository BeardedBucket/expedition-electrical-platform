import type {
  ComponentLibraryRecord,
  ComponentPowerPath,
  DcConversionDuty,
  DcConversionPathRating,
} from './component-library.js';
import type { WholeSystemEvaluationInput } from './engineering-passport-contracts.js';
import type { DcDesignInput } from './dc-system-design-contracts.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { projectWitness } from './circuit-demand-evidence.js';
import { publishedAmbientApplicability } from './published-rating-applicability.js';

export const directionalRatingBasis = 'directional-rating-applicability.v1';

export function currentDirectionalRatingInput(
  input: WholeSystemEvaluationInput,
): WholeSystemEvaluationInput {
  const topology = input.architecture.power_topology;
  return topology.directional_dc_conversion?.length && !topology.directional_rating_basis
    ? {
        ...input,
        architecture: {
          ...input.architecture,
          power_topology: { ...topology, directional_rating_basis: directionalRatingBasis },
        },
      }
    : input;
}

export interface InstalledDcConversionPoint {
  readonly edge_id: string;
  readonly assumption_id: string;
  readonly mode: 'charge' | 'supply';
  readonly enabled: boolean;
  readonly source_separation: 'confirmed' | 'unresolved';
  readonly external_source_domain_id?: string;
  /** Separately established project environment at this converter. */
  readonly ambient_c?: number;
  readonly ambient_assumption_id?: string;
}

const attributes = [
  'maximum_input_a',
  'maximum_input_w',
  'maximum_output_a',
  'maximum_output_w',
  'efficiency_fraction',
] as const satisfies readonly DcConversionDuty[];

export const directionalDesignAmbient = (input: DcDesignInput) =>
  input.assumptions.some(
    ({ id, origin, statement }) =>
      id === input.installation.assumption_id && origin === 'project' && statement.trim(),
  )
    ? input.installation.ambient_c
    : undefined;

export const directionalInstalledAmbient = (
  context: InstalledSystemContext,
  point?: InstalledDcConversionPoint,
) =>
  point?.ambient_assumption_id && projectWitness(context, point.ambient_assumption_id)
    ? point.ambient_c
    : undefined;

export const hasDirectionalScope = (rating: DcConversionPathRating) =>
  !!(rating.ambient_c || rating.additional_conditions?.length || rating.attribute_conditions);

export function applicableDirectionalDuty(
  rating: DcConversionPathRating | undefined,
  ambient: number | undefined,
) {
  if (!rating) return;
  if (!hasDirectionalScope(rating)) return { applicable: rating, complete: true, scope: [] };
  // Both ports and efficiency are independently published. A held directional
  // capacity can never substitute for a verified bound on the opposite port.
  const applicable: Partial<Record<DcConversionDuty, number>> = {};
  const scope = attributes.map((attribute) => {
    const result = publishedAmbientApplicability(
      [rating, rating.attribute_conditions?.[attribute]],
      ambient,
      false,
    );
    if (result.status === 'applicable') applicable[attribute] = rating[attribute];
    return { attribute, ...result };
  });
  return { applicable, complete: Object.keys(applicable).length === attributes.length, scope };
}

export function directionalDcRating(
  record: ComponentLibraryRecord | undefined,
  path: ComponentPowerPath | undefined,
) {
  const rating = path?.dc_conversion;
  if (
    !rating ||
    !record?.source_refs?.some(
      (source) =>
        source.id === rating.source_ref_id &&
        typeof source.content_hash === 'string' &&
        /^sha256:[a-f0-9]{64}$/.test(source.content_hash),
    )
  )
    return;
  const positive = (n: number) => Number.isFinite(n) && n > 0;
  if (
    ![
      rating.maximum_input_a,
      rating.maximum_input_w,
      rating.maximum_output_a,
      rating.maximum_output_w,
      rating.efficiency_fraction,
      rating.input_voltage_v.min,
      rating.input_voltage_v.max,
      rating.output_voltage_v.min,
      rating.output_voltage_v.max,
    ].every(positive) ||
    rating.efficiency_fraction > 1 ||
    rating.input_voltage_v.min > rating.input_voltage_v.max ||
    rating.output_voltage_v.min > rating.output_voltage_v.max
  )
    return;
  return rating;
}
