import type { FunctionalEngineeringResult } from './engineering-functions.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import type { InstalledPvVoltage } from './conditional-engineering.js';
import { projectWitness } from './circuit-demand-evidence.js';
import type { evaluateInstalledPvArrays } from './installed-pv-array.js';

export interface EstablishedPvInputs {
  readonly maximum_calculated_voc_v?: number;
  readonly calculated_array_isc_a?: number;
  readonly observed_pv_terminal_v?: number;
  readonly observed_battery_terminal_v?: number;
}

type Path = Extract<InstalledSystemContext['topology']['edges'][number], { kind: 'power_path' }>;

export function pathPvInputs(
  context: InstalledSystemContext,
  edge: Path,
  functional?: FunctionalEngineeringResult,
  installedArrays?: ReturnType<typeof evaluateInstalledPvArrays>,
): EstablishedPvInputs {
  const installedArray = installedArrays?.find((array) => array.path_edge_id === edge.id);
  if (installedArray) {
    const { maximum_calculated_voc_v, calculated_array_isc_a } = installedArray;
    return {
      ...(maximum_calculated_voc_v === undefined ? {} : { maximum_calculated_voc_v }),
      ...(calculated_array_isc_a === undefined ? {} : { calculated_array_isc_a }),
    };
  }
  const requirements = context.request.requirements;
  const uses =
    requirements.functional_engineering?.uses.filter(
      (u) => u.instance_id === edge.instance_id && u.power_path_id === edge.power_path_id,
    ) ?? [];
  const use = uses.length === 1 ? uses[0] : undefined;
  const arrays =
    requirements.functional_engineering?.arrays?.filter((a) => a.controller_use_id === use?.id) ??
    [];
  const array = arrays.length === 1 ? arrays[0] : undefined;
  const pvPort = context.bindings.get(edge.from)?.port_id;
  const ownsShape =
    !!array && array.strings.length > 0 && array.strings.every((s) => s.terminal_id === pvPort);
  const circuits =
    requirements.pv_circuits?.filter(
      (c) =>
        c.version === 'installed-pv-scenario.v3' && c.controller_instance_id === edge.instance_id,
    ) ?? [];
  const owned = ownsShape && circuits.length === 1;
  const authoritative = (ids: readonly string[]) =>
    ids.length > 0 &&
    ids.every((id) =>
      [...context.components.values()].some(
        (r) =>
          r.engineering_profile?.source_specification?.facts.some((f) => f.id === id) &&
          context.canUse(r, 'engineering_profile.source_specification.facts.' + id),
      ),
    );
  const voltages = owned
    ? array.strings.flatMap((s) => {
        const calc = functional?.calculations.find((c) => c.id === array.id + '.' + s.id + '.voc');
        return calc && authoritative(calc.fact_ids) ? [calc.value] : [];
      })
    : [];
  const whole = owned
    ? functional?.checks.find((c) => c.id === array.id + '.whole_input_isc')
    : undefined;
  const current = whole?.inputs as
    { complete_array?: boolean; upperIsc?: number | null } | undefined;
  return {
    ...(voltages.length ? { maximum_calculated_voc_v: Math.max(...voltages) } : {}),
    ...(whole &&
    authoritative(whole.fact_ids) &&
    current?.complete_array &&
    typeof current.upperIsc === 'number'
      ? { calculated_array_isc_a: current.upperIsc }
      : {}),
    ...(use?.input_voltage_v !== undefined ? { observed_pv_terminal_v: use.input_voltage_v } : {}),
    ...(use?.output_voltage_v !== undefined
      ? { observed_battery_terminal_v: use.output_voltage_v }
      : {}),
  };
}

export function reconcilePvPoint(
  context: InstalledSystemContext,
  edge: Path,
  established: EstablishedPvInputs,
) {
  const old = edge.pv_voltage_basis;
  const bound =
    old &&
    projectWitness(context, old.assumption_id) &&
    old.instance_id === edge.instance_id &&
    old.pv_binding_id === edge.from &&
    old.battery_binding_id === edge.to;
  if (!bound) return { point: undefined, conflict: false };
  const differs = (observed: number | undefined, reported: number | undefined) =>
    observed !== undefined && reported !== undefined && observed !== reported;
  const low = (observed: number | undefined, reported: number | undefined) =>
    observed !== undefined && reported !== undefined && reported < observed;
  const conflict =
    differs(established.observed_pv_terminal_v, old.terminal_pv_v) ||
    differs(established.observed_battery_terminal_v, old.terminal_battery_v) ||
    low(established.maximum_calculated_voc_v, old.cold_array_voc_v) ||
    low(established.calculated_array_isc_a, old.array_isc_a);
  const point: InstalledPvVoltage = {
    ...old,
    ...(established.observed_pv_terminal_v !== undefined
      ? { terminal_pv_v: established.observed_pv_terminal_v }
      : {}),
    ...(established.observed_battery_terminal_v !== undefined
      ? { terminal_battery_v: established.observed_battery_terminal_v }
      : {}),
    // A computed voltage at the selected cell temperature is a lower bound
    // on worst cold Voc. It may block, but cannot fabricate a complete envelope.
    ...(old.cold_array_voc_v !== undefined && established.maximum_calculated_voc_v !== undefined
      ? { cold_array_voc_v: Math.max(old.cold_array_voc_v, established.maximum_calculated_voc_v) }
      : {}),
    ...(established.calculated_array_isc_a !== undefined
      ? { array_isc_a: Math.max(old.array_isc_a ?? 0, established.calculated_array_isc_a) }
      : {}),
  };
  return { point, conflict };
}
