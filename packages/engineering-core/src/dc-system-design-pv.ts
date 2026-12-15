import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import type { ComponentLibraryRecord } from './component-library.js';
import {
  usesExactPv,
  type DcDesignInput,
  type DcDesignSource,
} from './dc-system-design-contracts.js';
import {
  pvEnvelopeInputVersion,
  evaluatePvControllerCapacity,
  type PvInstallation,
} from './engineering-envelope.js';
import { evaluatePublishedEngineeringEnvelope } from './engineering-envelope-authority.js';
import type { PvTracker } from './engineering-profile.js';
import {
  availablePvInputW,
  exactPvInputChecks,
  pvControllerOperating,
} from './pv-controller-operating.js';

type Solar = NonNullable<DcDesignInput['solar']>;
type ArrayChoice = {
  id: string;
  module: ComponentLibraryRecord;
  port_id: string;
  series_count: number;
  parallel_count: number;
  module_count: number;
  reference_vmp_v: number;
  reference_imp_a: number;
  reference_power_w: number;
  mounting_status: 'satisfied' | 'unresolved';
};

export const projectSolarBasis = (input: DcDesignInput, id: string | undefined) =>
  input.assumptions.find(
    (row) => row.id === id && row.origin === 'project' && row.statement.trim(),
  );

/** A rectangular usable space is a single obstruction-free project premise.
 * The proposal checks a grid in either uniform orientation. It has no authority
 * over setbacks, mixed orientations, edge clearance or actual roof geometry. */
function mountingCapacity(input: DcDesignInput, module: ComponentLibraryRecord, solar: Solar) {
  const { dimensions_mm: mm } = module;
  const { mounting } = solar;
  if (!projectSolarBasis(input, mounting.assumption_id) || !mm || !mm.x || !mm.y) return;
  const { usable_width_m: width, usable_height_m: height, module_gap_m: gap } = mounting;
  const fit = (x: number, y: number) =>
    Math.floor((width + gap) / (x + gap)) * Math.floor((height + gap) / (y + gap));
  return Math.max(fit(mm.x / 1000, mm.y / 1000), fit(mm.y / 1000, mm.x / 1000));
}

export function solarArrayChoices(input: DcDesignInput) {
  const solar = input.solar!;
  const candidates: ArrayChoice[] = [];
  let missing = false;
  const modules = input.catalog.filter(
    (record) =>
      (record.engineering_profile?.pv || record.id === solar.fixed_module_id) &&
      (!solar.fixed_module_id || record.id === solar.fixed_module_id),
  );
  for (const module of modules) {
    const profile = module.engineering_profile?.pv;
    const port = module.ports?.filter((p) => p.domain === 'dc' && p.direction === 'output');
    const voltage = profile?.vmp_v?.value;
    const current = profile?.imp_a?.value;
    const power = profile?.pmax_w?.value;
    if (
      !hasCurrentCanonicalVerification(module) ||
      port?.length !== 1 ||
      !voltage ||
      !current ||
      !power
    ) {
      missing = true;
      continue;
    }
    const capacity = mountingCapacity(input, module, solar);
    const maximum = Math.min(
      solar.mounting.maximum_modules,
      capacity ?? solar.mounting.maximum_modules,
    );
    for (let count = 1; count <= maximum; count++) {
      if (
        count * power < solar.minimum_reference_power_w ||
        (solar.fixed_module_count !== undefined && count !== solar.fixed_module_count)
      )
        continue;
      for (let parallel = 1; parallel <= count; parallel++) {
        if (count % parallel !== 0) continue;
        const series = count / parallel;
        if (
          solar.fixed_layout &&
          (solar.fixed_layout.series_count !== series ||
            solar.fixed_layout.parallel_count !== parallel)
        )
          continue;
        candidates.push({
          id: module.id + ':' + series + 's' + parallel + 'p',
          module,
          port_id: port[0]!.id,
          series_count: series,
          parallel_count: parallel,
          module_count: count,
          reference_vmp_v: voltage * series,
          reference_imp_a: current * parallel,
          reference_power_w: power * count,
          mounting_status: capacity === undefined ? 'unresolved' : 'satisfied',
        });
      }
    }
  }
  return {
    choices: candidates.sort(
      (a, b) =>
        a.module_count - b.module_count ||
        Number(a.mounting_status !== 'satisfied') - Number(b.mounting_status !== 'satisfied') ||
        a.parallel_count - b.parallel_count ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    ),
    missing: missing || !modules.length,
  };
}

export type DcSolarArrayChoice = ReturnType<typeof solarArrayChoices>['choices'][number];

/** Materialize the selected array as one source in the existing dispatch
 * inventory. The original portable request retains its resource premises. A
 * missing resource window is excluded from delivery and carries its own hold. */
export function withSolarSource(
  input: DcDesignInput,
  array: DcSolarArrayChoice,
  solar = input.solar!,
) {
  const resourceBasis = projectSolarBasis(input, solar.resource_assumption_id);
  const physicalCurrent = array.reference_imp_a * (solar.cell_conditions?.imp_upper_factor ?? 1);
  const source: DcDesignSource = {
    id: solar.id,
    voltage_v: array.reference_vmp_v,
    maximum_current_a: physicalCurrent,
    ...(solar.regulation ? { regulation: solar.regulation } : {}),
    ...(solar.output_fault ? { output_fault: solar.output_fault } : {}),
  };
  const resource = (fraction: number | undefined) =>
    resourceBasis && fraction !== undefined ? fraction * array.reference_power_w : undefined;
  return {
    ...input,
    additional_sources: [...(input.additional_sources ?? []), source],
    operating_cases: input.operating_cases.map((point) => {
      let otherSources = point.additional_source_available_w;
      let fraction = input.solar_groups
        ? point.solar_available_fractions?.[solar.id]
        : point.solar_available_fraction;
      const availability = () => {
        const supplied = resource(fraction);
        return supplied === undefined
          ? { ...otherSources }
          : { ...otherSources, [source.id]: supplied };
      };
      return {
        ...point,
        additional_source_available_w: availability(),
        ...(point.changes
          ? {
              changes: point.changes.map((change) => {
                otherSources = change.additional_source_available_w ?? otherSources;
                fraction =
                  (input.solar_groups
                    ? change.solar_available_fractions?.[solar.id]
                    : change.solar_available_fraction) ?? fraction;
                return { ...change, additional_source_available_w: availability() };
              }),
            }
          : {}),
      };
    }),
    fixed_equipment: solar.fixed_controller_id
      ? [
          ...input.fixed_equipment,
          {
            role: 'charging' as const,
            source_id: source.id,
            component_id: solar.fixed_controller_id,
          },
        ]
      : input.fixed_equipment,
  };
}

type TerminalPlacement = { tracker: PvTracker; terminal_id: string };
export function pvTerminalChoices(controller: ComponentLibraryRecord, array: DcSolarArrayChoice) {
  const trackers = controller.engineering_profile?.trackers ?? [];
  const destinations: TerminalPlacement[] = trackers
    .flatMap((tracker) =>
      tracker.grouping_status === 'source_supported'
        ? (tracker.terminal_ids ?? []).flatMap((terminal_id) => {
            const port = controller.ports?.find((p) => p.id === terminal_id);
            return port?.domain === 'dc' && port.direction === 'input'
              ? [{ tracker, terminal_id }]
              : [];
          })
        : [],
    )
    .sort((a, b) => (a.terminal_id < b.terminal_id ? -1 : a.terminal_id > b.terminal_id ? 1 : 0));
  const placements: TerminalPlacement[][] = [];
  // Terminals are physical pairs with one home run each. A same-tracker
  // assignment additionally requires the product's explicit input sharing.
  // Eight physical input pairs cap the assignment space at 256 subsets
  // before the shared attempt budget limits expensive installed replays.
  if (destinations.length > 8) return placements;
  const visit = (start: number, group: TerminalPlacement[]) => {
    if (group.length === array.parallel_count) {
      placements.push(group);
      return;
    }
    for (
      let index = start;
      index <= destinations.length - (array.parallel_count - group.length);
      index++
    ) {
      const next = destinations[index]!;
      if (
        next.tracker.input_sharing !== 'permitted' &&
        group.some(({ tracker }) => tracker.id === next.tracker.id)
      )
        continue;
      visit(index + 1, [...group, next]);
    }
  };
  visit(0, []);
  return placements;
}

export function evaluateSolarArray(
  input: DcDesignInput,
  array: DcSolarArrayChoice,
  controller: ComponentLibraryRecord,
  placements: ReturnType<typeof pvTerminalChoices>[number],
  volts: number,
) {
  const solar = input.solar!;
  const cells = solar.cell_conditions;
  const cellBasis = projectSolarBasis(input, cells?.assumption_id);
  const pv: PvInstallation = {
    controller_id: controller.id,
    strings: placements.map(({ tracker, terminal_id }, i) => ({
      id: (input.solar_groups ? solar.id + '.pv-string-' : 'pv-string-') + (i + 1),
      module_id: array.module.id,
      series_count: array.series_count,
      tracker_id: tracker.id,
      terminal_id,
    })),
    battery_nominal_v: volts,
    ...(cells && cellBasis
      ? {
          cell_min_c: cells.cold_c,
          cell_max_c: cells.hot_c,
          start_cell_c: cells.startup_c,
          restart_cell_c: cells.restart_c,
          irradiance_w_m2: cells.irradiance_w_m2,
          spectrum: cells.spectrum,
          battery_max_v: cells.battery_max_v,
          current_upper_factors: {
            isc: cells.isc_upper_factor,
            imp: cells.imp_upper_factor,
            rationale: cellBasis.statement,
          },
          cell_temperature_rationale: cells.basis + ': ' + cellBasis.statement,
        }
      : {}),
  };
  const exact = usesExactPv(input);
  const profiles = [array.module.engineering_profile, controller.engineering_profile];
  const envelope =
    profiles.every((p) => p !== undefined) && hasCurrentCanonicalVerification(controller)
      ? evaluatePublishedEngineeringEnvelope(
          {
            ...pvEnvelopeInputVersion(controller),
            profiles: profiles.filter((p) => p !== undefined),
            pv,
          },
          exact,
        )
      : undefined;
  // The separately installed physical proof owns this legacy open item.
  const checks =
    envelope?.checks.filter((check) => check.code !== 'installation_constraints') ?? [];
  const trackerLimits = checks.filter(({ code }) => code === 'conditional_pv_power');
  const profile = controller.engineering_profile?.pv_controller_limits;
  const perStringIsc =
    cells && array.module.engineering_profile?.pv?.isc_a
      ? array.module.engineering_profile.pv.isc_a.value * cells.isc_upper_factor
      : null;
  const shared = evaluatePvControllerCapacity(controller.id, envelope ? profile : undefined, {
    ...(trackerLimits.length && trackerLimits.every(({ actual }) => actual !== undefined)
      ? { referenceW: trackerLimits.reduce((sum, row) => sum + row.actual!, 0) }
      : {}),
    ...(cellBasis && cells ? { imp: array.reference_imp_a * cells.imp_upper_factor } : {}),
    ...(cellBasis && perStringIsc !== null ? { isc: perStringIsc * array.parallel_count } : {}),
  });
  const operating = pvControllerOperating(
    controller,
    envelope ? profile : undefined,
    pv,
    checks,
    volts,
    exact,
  );
  const electrical = [
    ...checks,
    ...shared,
    ...(exact
      ? pv.strings.flatMap((string) =>
          exactPvInputChecks(controller, string, checks, envelope?.calculations ?? []),
        )
      : []),
  ];
  const status =
    operating.status === 'blocked' || electrical.some((check) => check.status === 'BLOCKED')
      ? ('blocked' as const)
      : operating.status === 'unresolved' ||
          !electrical.length ||
          electrical.some((check) => check.status === 'UNRESOLVED') ||
          array.mounting_status !== 'satisfied' ||
          !projectSolarBasis(input, solar.resource_assumption_id) ||
          input.operating_cases.some(
            (point) =>
              (input.solar_groups
                ? point.solar_available_fractions?.[solar.id]
                : point.solar_available_fraction) === undefined,
          )
        ? ('unresolved' as const)
        : ('satisfied' as const);
  const maxima = envelope?.calculations.filter((calc) => /\.(cold|hot)_voc$/.test(calc.id));
  const minima = envelope?.calculations.filter((calc) => /\.(cold|hot)_vmp$/.test(calc.id));
  return {
    status,
    installation: pv,
    electrical,
    calculations: envelope?.calculations ?? [],
    max_voc_v: maxima?.length ? Math.max(...maxima.map(({ value }) => value)) : null,
    min_vmp_v: minima?.length ? Math.min(...minima.map(({ value }) => value)) : null,
    per_string_isc_a: perStringIsc,
    controller_operating_status: operating.status,
    tracker_limits: operating.trackers,
    usable_input_w:
      operating.input_limit_w === undefined
        ? null
        : availablePvInputW(array.reference_power_w, operating.input_limit_w, operating.trackers),
  };
}
