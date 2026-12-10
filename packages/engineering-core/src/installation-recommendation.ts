import type { EngineeringPassport } from './engineering-passport-contracts.js';
import { buildPreferenceFronts, compareSystemOptions } from './preference-comparison.js';
import type { PreferenceProfile, SystemOption, TradeoffFact } from './recommendation-contracts.js';

type Receipt = NonNullable<EngineeringPassport['practical_installation']>;

export function installationPreferenceFacts(
  option: SystemOption,
  receipt: Receipt,
): readonly TradeoffFact[] {
  const { cost, installed_mass, inventory, outstanding_requirements } = receipt.purchasing;
  const knownCost =
    cost.complete && cost.known_subtotals.length === 1 ? cost.known_subtotals[0] : undefined;
  return option.facts
    .filter(({ subject }) => subject.kind === 'system')
    .map((fact) => {
      const exact =
        fact.kind === 'purchase_cost'
          ? { value: knownCost?.amount, unit: knownCost?.currency ?? null, path: 'cost' }
          : fact.kind === 'weight'
            ? { value: installed_mass.total, unit: 'kg', path: 'installed_mass' }
            : fact.kind === 'component_count'
              ? {
                  value: outstanding_requirements?.length
                    ? null
                    : inventory
                        .filter(({ unit }) => unit === 'each')
                        .reduce((sum, row) => sum + (row.installed_quantity ?? 0), 0),
                  unit: 'count',
                  path: 'inventory',
                }
              : fact.kind === 'reuse_existing'
                ? {
                    value: inventory
                      .filter(
                        ({ acquisition, unit }) => acquisition === 'retained' && unit === 'each',
                      )
                      .reduce((sum, row) => sum + (row.installed_quantity ?? 0), 0),
                    unit: 'count',
                    path: 'inventory',
                  }
                : undefined;
      if (!exact) return fact;
      return {
        id: fact.id + ':fitted:' + receipt.plan_id,
        kind: fact.kind,
        option_id: fact.option_id,
        subject: fact.subject,
        identity: 'derived',
        fact:
          exact.value === undefined || exact.value === null
            ? {
                state: 'unknown',
                reason: 'The exact fitted aggregate is incomplete or uses multiple currencies.',
              }
            : { state: 'known', value: exact.value },
        unit: exact.unit,
        completeness: exact.value === undefined || exact.value === null ? 'incomplete' : 'complete',
        provenance: [
          {
            owner: 'engineering_derived',
            snapshot_digest: option.passport.passport_digest,
            pointer: '/practical_installation/purchasing/' + exact.path,
            source_refs: [],
          },
        ],
      };
    });
}

interface PracticalCandidateSummary {
  readonly plan_id: string;
  readonly electrical: 'satisfied' | 'blocked' | 'unresolved';
  readonly proposed_installation: 'satisfied' | 'blocked' | 'unresolved';
  readonly procurement?: Receipt['status']['procurement'];
  readonly unavailable_item_ids?: readonly string[];
  readonly preference_facts: readonly TradeoffFact[];
  readonly advisory_eligible: boolean;
}

export function practicalRecommendation(
  candidates: readonly {
    readonly house_voltage_v: number;
    readonly search?: {
      readonly coverage?: string;
      readonly attempts: readonly { practical?: unknown }[];
    };
  }[],
  preference: PreferenceProfile,
) {
  const checked = candidates.flatMap(({ house_voltage_v, search }) =>
    (search?.attempts ?? []).flatMap(({ practical }, index) => {
      if (!practical) return [];
      // Search attaches only summaries produced by the installed evaluator.
      // Portable replay reconstructs this projection together with the design.
      const summary = practical as PracticalCandidateSummary;
      return [{ id: String(house_voltage_v) + ':' + index, house_voltage_v, ...summary }];
    }),
  );
  const eligible = checked
    .filter(
      ({ electrical, proposed_installation, advisory_eligible, procurement }) =>
        electrical === 'satisfied' &&
        proposed_installation === 'satisfied' &&
        advisory_eligible &&
        procurement !== 'blocked',
    )
    .map(({ id, preference_facts }) => ({
      id,
      engineering_status: 'satisfied' as const,
      facts: preference_facts,
    }));
  const comparisons = eligible.flatMap((left, i) =>
    eligible.slice(i + 1).map((right) => compareSystemOptions(left, right, preference)),
  );
  return {
    coverage: candidates.some(({ search }) => search?.coverage !== 'exhausted')
      ? ('incomplete' as const)
      : ('evaluated_attempts' as const),
    evaluated_options: checked.map(
      ({
        id,
        plan_id,
        house_voltage_v,
        electrical,
        proposed_installation,
        advisory_eligible,
        procurement,
        unavailable_item_ids,
      }) => ({
        id,
        plan_id,
        house_voltage_v,
        electrical,
        proposed_installation,
        advisory_eligible,
        ...(procurement === undefined ? {} : { procurement, unavailable_item_ids }),
      }),
    ),
    comparisons,
    preference_fronts: buildPreferenceFronts(
      eligible.map(({ id }) => id),
      comparisons,
    ),
  };
}
