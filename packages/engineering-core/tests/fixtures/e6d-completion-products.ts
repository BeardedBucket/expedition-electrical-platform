import type { AcLoadConnection } from '../../src/ac-design-contracts.js';
import type { AcAutomaticFaultBasis } from '../../src/ac-fault-contracts.js';
import type { DcDesignInput } from '../../src/dc-system-design.js';
import { fictionalParallelFaultScope } from './e6d-parallel-fault-scope.js';
import { fittedBasis } from './e6c3-ac-products.js';
import { fixtureAcFaultStudy, range } from './e6c4-ac-fault-products.js';
import {
  assignedChargerReference,
  coordinatedParallelReference,
  coordinatedSplitReference,
  splitAssistReference,
  splitTransientReference,
} from './e6d-ac-products.js';
import { revisedFixture } from './parallel-conductor-products.js';

const current = 'dc-system-design.v21' as const;
const primaryId = 'ac.inverter';
const secondaryId = 'ac.inverter.secondary';
const timed = { duration_s: 2, minimum_repeat_interval_s: 60 };
const timedDc = { voltage_v: range(23.25, 24.5), maximum_input_a: 80, minimum_efficiency: 0.85 };
// These are independent synthetic authority values. The fit-derived commitments
// bind the studied conditions and do not establish any of the electrical bounds.
const individualStudy = (assumption: string) => ({
  ...fixtureAcFaultStudy(assumption, range(119, 121), 85),
  prospective_a: range(150, 625),
});

export function qualifiedParallelReference(
  studies?: AcAutomaticFaultBasis['parallel_output_studies'],
): DcDesignInput {
  const base = coordinatedParallelReference();
  const basis = base.automatic_ac_fault_basis!;
  const selections =
    studies ??
    fictionalParallelFaultScope.map((site) =>
      parallelStudyAt(base.installation.assumption_id, site),
    );
  const byPrimary = basis.sources.filter(
    ({ source_instance_id }) => source_instance_id === primaryId,
  );
  return {
    ...base,
    id: 'fictional-same-phase-coordinated-fault-study',
    schema_version: current,
    catalog: base.catalog.map((row) =>
      row.ac_equipment?.role === 'protection' && row.circuit_protection?.kind === 'breaker'
        ? revisedFixture(row, {
            circuit_protection: {
              ...row.circuit_protection,
              applications: row.circuit_protection.applications.map((app) =>
                app.breaker
                  ? { ...app, breaker: { ...app.breaker, direction: 'bidirectional' as const } }
                  : app,
              ),
            },
          })
        : row,
    ),
    automatic_ac_fault_basis: {
      ...basis,
      cases: basis.cases.map((row) => ({ ...row, qualification: 'automatic_or_scoped_study' })),
      sources: byPrimary.flatMap((row) => [
        { ...row, voltage_v: range(119, 121) },
        {
          ...row,
          voltage_v: range(119, 121),
          source_instance_id: secondaryId,
          component_id: 'fixture.aster.e6d-secondary-inverter',
        },
      ]),
      parallel_output_studies: selections,
    },
  };
}

export function parallelStudyAt(
  assumption: string,
  site: Pick<
    NonNullable<AcAutomaticFaultBasis['parallel_output_studies']>[number],
    'site_id' | 'scope_digest' | 'electrical_conditions'
  >,
): NonNullable<AcAutomaticFaultBasis['parallel_output_studies']>[number] {
  return {
    ...site,
    interruption: 'joint_envelope_through_total_clearing',
    study: {
      ...fixtureAcFaultStudy(assumption, range(119, 121), 140),
      prospective_a: range(300, 900),
    },
    contributors: [primaryId, secondaryId].map((instance_id) => ({
      instance_id,
      study: individualStudy(assumption),
    })),
  };
}

export function aboveContinuousNativeReference(
  watts = 60,
  duration = 1,
  gap = 120,
  authority = true,
): DcDesignInput {
  const base = splitTransientReference(gap);
  return {
    ...base,
    schema_version: current,
    ac: {
      ...base.ac!,
      loads: base.ac!.loads.map((load) =>
        load.startup?.kind === 'event'
          ? {
              ...load,
              startup: {
                ...load.startup,
                real_w: load.running_w + watts,
                apparent_va: load.running_w + watts,
                duration_s: duration,
              },
            }
          : load,
      ),
    },
    catalog: base.catalog.map((row) => {
      const profile = row.ac_equipment;
      if (!profile?.inversion) return row;
      const { timed_inversion, ...split } = profile.split_phase!;
      return revisedFixture(row, {
        ac_equipment: {
          ...profile,
          continuous: { ...profile.continuous, real_w: 990, apparent_va: 990 },
          inversion: { ...profile.inversion, real_w: 990, apparent_va: 990 },
          split_phase: { ...split, ...(authority && timed_inversion ? { timed_inversion } : {}) },
        },
      });
    }),
  };
}

function withTimedStorage(base: DcDesignInput): DcDesignInput {
  const storage = splitTransientReference();
  return {
    ...base,
    installation: storage.installation,
    storage: storage.storage,
    fixed_equipment: [
      ...base.fixed_equipment.filter((row) => row.role !== 'storage'),
      ...storage.fixed_equipment,
    ],
    assumptions: [
      ...new Map(
        [...base.assumptions, ...storage.assumptions].map((row) => [row.id, row]),
      ).values(),
    ],
    cables: [...new Map([...base.cables, ...storage.cables].map((row) => [row.id, row])).values()],
    catalog: [
      ...new Map(
        [...base.catalog, ...storage.catalog.filter((row) => !row.ac_equipment)].map((row) => [
          row.id,
          row,
        ]),
      ).values(),
    ],
  };
}

function timedReference(base: DcDesignInput, gap: number): DcDesignInput {
  const prepared = withTimedStorage(base);
  const loads = prepared.ac!.loads.map((row, i) =>
    i < 2
      ? {
          ...row,
          startup: {
            kind: 'event' as const,
            real_w: row.running_w + 60,
            apparent_va: row.running_w + 60,
            duration_s: 1,
            minimum_repeat_interval_s: 60,
            dc_supply: {
              assumption_id: base.installation.assumption_id,
              contribution: 'battery_only' as const,
              current_sharing: { available_strings: 2, maximum_string_fraction: 0.6 },
              accounting: 'envelope_only' as const,
            },
          },
        }
      : row,
  );
  const result: DcDesignInput = {
    ...prepared,
    schema_version: current,
    ac: { ...prepared.ac!, loads },
  };
  return {
    ...result,
    fitted_operation: {
      ...fittedBasis(result),
      scheduled_ac_events: [
        { load_id: loads[0]!.id, at_h: 0.05 },
        { load_id: loads[1]!.id, at_h: 0.05 + gap / 3600 },
      ],
    },
  };
}

const loadConnections: readonly AcLoadConnection[] = ['l1_neutral', 'l2_neutral', 'l1_l2'];

export function coordinatedTimedReference(gap = 120, published = true): DcDesignInput {
  const base = coordinatedSplitReference();
  return timedReference(
    {
      ...base,
      id: 'fictional-opposed-timed-inverters',
      catalog: base.catalog.map((row) => {
        const profile = row.ac_equipment;
        if (!profile?.inverter_coordination) return row;
        return revisedFixture(row, {
          ac_equipment: {
            ...profile,
            inversion: {
              ...profile.inversion!,
              real_w: profile.inverter_coordination[0]!.role === 'primary' ? 630 : 380,
              timed: { ...timed, real_w: 800, apparent_va: 800, rms_a: 8 },
              timed_dc: { ...timedDc, minimum_efficiency: profile.inversion!.efficiency },
            },
            inverter_coordination: profile.inverter_coordination.map((mode) => ({
              ...mode,
              maximum_group_w: 985,
              maximum_group_va: 985,
              ...(published
                ? {
                    timed: {
                      ...timed,
                      load_connections: loadConnections,
                      maximum_group_w: 1300,
                      maximum_group_va: 1300,
                    },
                  }
                : {}),
            })),
          },
        });
      }),
    },
    gap,
  );
}

export function assistTimedReference(gap = 120, published = true): DcDesignInput {
  const base = splitAssistReference();
  const [first, recovered, autonomous] = base.operating_cases;
  // The first peak reduces charging while still enabled. The project then
  // commands the charger off before the first timed occurrence. This makes
  // the timed publication independent of the steady charger response.
  return timedReference(
    {
      ...base,
      id: 'fictional-split-phase-assist-timed-events',
      operating_cases: [
        { ...recovered!, id: 'charging-before-peak', hours: 0.02 },
        { ...first!, id: 'peak-reduces-charging', hours: 0.02 },
        {
          ...first!,
          id: 'peak-with-charger-disabled',
          hours: 0.21,
          ac: { ...first!.ac!, charge_enabled: false },
        },
        recovered!,
        autonomous!,
      ],
      catalog: base.catalog.map((row) => {
        const profile = row.ac_equipment;
        if (!profile?.power_assist || !profile.inversion) return row;
        return revisedFixture(row, {
          ac_equipment: {
            ...profile,
            inversion: {
              ...profile.inversion,
              timed: { ...timed, real_w: 1600, apparent_va: 1600, rms_a: 14 },
              timed_dc: timedDc,
            },
            power_assist: {
              ...profile.power_assist,
              ...(published
                ? {
                    timed_split_phase: {
                      ...timed,
                      source: 'shore' as const,
                      load_connections: loadConnections,
                      external_response: 'continuous_source_envelope' as const,
                      charger_response: 'already_disabled' as const,
                    },
                  }
                : {}),
            },
          },
        });
      }),
    },
    gap,
  );
}

export function automaticFallbackReference(
  options: { control?: boolean; tolerance?: number; ready?: boolean } = {},
): DcDesignInput {
  const base = assignedChargerReference('l1_neutral', { combined: true });
  const design = base.ac!;
  const [external] = base.operating_cases;
  const service = ['line-to-line'];
  const externalPoint = { ...external!.ac!, active_load_ids: service };
  return {
    ...base,
    id: 'fictional-bounded-source-loss-fallback',
    schema_version: current,
    operating_cases: [
      { ...external!, id: 'shore-supply', hours: 0.125, ac: externalPoint },
      {
        ...external!,
        id: 'lost-shore',
        hours: 0.125,
        ac: { ...externalPoint, available_sources: [] },
      },
    ],
    mission: { horizon_h: 0.25 },
    storage: {
      ...base.storage,
      operation: { ...base.storage.operation!, discharge_enabled: options.ready !== false },
    },
    ac: {
      ...design,
      transitions: [
        ...(design.transitions ?? []).map((row) => ({ ...row, required: false })),
        {
          id: 'automatic-shore-loss',
          assumption_id: design.installation.assumption_id,
          from: 'shore',
          to: 'inverter',
          activation: 'automatic_on_source_loss',
          load_ids: service,
          required: true,
          automatic_operation: {
            maximum_interruption_ms: 18,
            readiness: 'battery_and_inverter_ready',
            restoration: 'explicit_selection',
          },
        },
      ],
      loads: design.loads
        .filter((row) => service.includes(row.id))
        .map((row) => ({ ...row, maximum_interruption_ms: options.tolerance ?? 20 })),
    },
    catalog: base.catalog.map((row) => {
      const profile = row.ac_equipment;
      if (!profile?.transition_service || options.control === false) return row;
      return revisedFixture(row, {
        ac_equipment: {
          ...profile,
          transition_service: [
            ...profile.transition_service,
            ...profile.transition_service.map((entry) => ({
              ...entry,
              activation: 'automatic_on_source_loss' as const,
              automatic_control: {
                trigger: 'selected_external_source_lost' as const,
                open_configuration: profile.mode_configurations!.off!,
                inversion_path_id: profile.inversion!.path_id,
                inverter_separation: 'physical_open_inverter_output' as const,
                readiness: 'battery_and_inverter_ready' as const,
                restoration: 'explicit_selection' as const,
              },
            })),
          ],
        },
      });
    }),
  };
}
