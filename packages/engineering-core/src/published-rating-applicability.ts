import type { ComponentLibraryRange } from './component-library.js';

type RangeCondition = {
  readonly dimension: string;
  readonly published?: ComponentLibraryRange;
  readonly operating?: ComponentLibraryRange | number;
};

export interface PublishedAmbientConditions {
  readonly ambient_c?: ComponentLibraryRange;
  readonly additional_conditions?: readonly string[];
}

export const protectionEnvironmentBasis = 'published-protection-environment.v1' as const;

export function publishedProtectionEnvironment(
  rating: PublishedAmbientConditions & { readonly rating_environment_basis?: string },
  ambient: number | undefined,
) {
  // Older protection records required an explicit range. Only an interpreted
  // publication that admits unreported ambient can use an unstated condition.
  const environment = publishedAmbientApplicability([rating], ambient, true);
  return !rating.ambient_c && rating.rating_environment_basis !== protectionEnvironmentBasis
    ? { ...environment, status: 'unconfirmed' as const }
    : environment;
}

/** Match the whole operating interval. A missing declaration carries no
 * applicability claim. A point outside a published rating scope establishes
 * no credit at that rating; explicit hard limits are evaluated separately. */
export function publishedRatingApplicability(conditions: readonly RangeCondition[]) {
  const evidence = conditions.map(({ dimension, published, operating }) => {
    const actual = typeof operating === 'number' ? { min: operating, max: operating } : operating;
    const result = !published
      ? 'unstated'
      : !actual
        ? 'unconfirmed'
        : actual.min <= actual.max && published.min <= actual.min && actual.max <= published.max
          ? 'covered'
          : 'outside_scope';
    return { dimension, published: published ?? null, operating: actual ?? null, result };
  });
  const dimensions = (state: (typeof evidence)[number]['result']) =>
    evidence.filter(({ result }) => result === state).map(({ dimension }) => dimension);
  const unstated = dimensions('unstated');
  const unconfirmed = dimensions('unconfirmed');
  const outside = dimensions('outside_scope');
  return {
    evidence,
    status: outside.length
      ? ('outside_scope' as const)
      : unconfirmed.length
        ? ('unconfirmed' as const)
        : ('applicable' as const),
    warnings: [
      ...(unstated.length
        ? [
            {
              code: 'published_rating_conditions_unstated',
              message: `The publication does not state rating conditions for ${unstated.join(', ')}. Actual capability can depend on operating conditions or installation.`,
            },
          ]
        : []),
      ...(unconfirmed.length
        ? [
            {
              code: 'published_rating_conditions_unconfirmed',
              message: `Project evidence for ${unconfirmed.join(', ')} is needed to establish this rating's applicability.`,
            },
          ]
        : []),
      ...(outside.length
        ? [
            {
              code: 'published_rating_conditions_outside_scope',
              message: `The operating point for ${outside.join(', ')} is outside the published rating scope. Available capability at this point is unestablished.`,
            },
          ]
        : []),
    ],
  };
}

export function publishedMeasurementApplicability(
  quantity: string,
  rating: {
    readonly range?: ComponentLibraryRange;
    readonly temperature_c?: ComponentLibraryRange;
  },
  reading: number | undefined,
  ambient: number | undefined,
) {
  return publishedRatingApplicability([
    { dimension: quantity, published: rating.range, operating: reading },
    { dimension: 'ambient_c', published: rating.temperature_c, operating: ambient },
  ]);
}

/** A scoped assertion inherits every applicable shared condition. Retained
 * conditions the evaluator cannot interpret still withhold that assertion. */
export function publishedAmbientApplicability(
  scopes: readonly (PublishedAmbientConditions | undefined)[],
  ambient: number | undefined,
  reportUnstated: boolean,
) {
  const ranges = scopes.flatMap((scope) =>
    scope?.ambient_c
      ? [{ dimension: 'ambient_c', published: scope.ambient_c, operating: ambient }]
      : [],
  );
  const result = publishedRatingApplicability(
    ranges.length || !reportUnstated ? ranges : [{ dimension: 'ambient_c', operating: ambient }],
  );
  const unsupported = scopes.flatMap((scope) => scope?.additional_conditions ?? []);
  return {
    ...result,
    status:
      unsupported.length && result.status === 'applicable'
        ? ('unconfirmed' as const)
        : result.status,
    warnings: unsupported.length
      ? [
          ...result.warnings.filter(({ code }) => code !== 'published_rating_conditions_unstated'),
          {
            code: 'published_rating_conditions_unconfirmed',
            message:
              'The publication retains an additional condition whose exact applicability is unconfirmed.',
          },
        ]
      : result.warnings,
    unsupported,
  };
}
