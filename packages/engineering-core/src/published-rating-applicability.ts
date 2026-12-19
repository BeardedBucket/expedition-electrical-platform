import type { ComponentLibraryRange } from './component-library.js';

type RangeCondition = {
  readonly dimension: string;
  readonly published?: ComponentLibraryRange;
  readonly operating?: ComponentLibraryRange | number;
};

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
