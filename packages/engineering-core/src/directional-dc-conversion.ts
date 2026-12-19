import type { ComponentLibraryRecord, ComponentPowerPath } from './component-library.js';
import type { WholeSystemEvaluationInput } from './engineering-passport-contracts.js';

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
