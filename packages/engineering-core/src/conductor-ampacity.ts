import table from '../../../data/rules/us-33cfr-183-table5.v1.json' with { type: 'json' };
import type { ConductorLeg } from './installed-circuit.js';
import type { ComponentLibraryRange as Range } from './component-library.js';
import type { PassportStatus } from './engineering-passport-contracts.js';

/** The installed declaration binds the identified leg to the assessed physical
 * wire and regulatory scope. It supplies no current from the table. */
export interface InstalledConductorTableWitness {
  readonly assumption_id: string;
  readonly awg?: string;
  readonly insulation_temperature_c?: number;
  readonly stranded?: boolean;
  readonly engine_space?: boolean;
  readonly routing?: 'separate' | 'multiconductor_sheath';
  readonly exposed_extension_in?: number;
  readonly section_425?: 'applies' | 'excluded';
}

export interface TableConductor {
  readonly id: string;
  readonly material?: string;
  readonly parallel_count?: number;
  readonly witness?: InstalledConductorTableWitness;
}

table.rows.forEach(Object.freeze);
table.group_factors.forEach(Object.freeze);
Object.values(table).filter(Array.isArray).forEach(Object.freeze);
Object.freeze(table);
export const coastGuardTable5 = table;

type InstalledCorrection = {
  readonly environment: string;
  readonly current_carrying_conductors: number;
  readonly insulation_temperature_c: number;
};
export interface ConductorAmpacityCorrection {
  readonly version: 'scoped-conductor-ampacity.v1';
  readonly installed: InstalledCorrection;
  readonly publications: readonly {
    readonly assumption_id: string;
    readonly source: { readonly url: string; readonly locator: string };
    readonly material: string;
    readonly area_mm2: number;
    readonly insulation_type: string;
    readonly installation: InstalledCorrection;
    readonly routing: string;
    readonly bundle_size: number;
    readonly ambient_c: Range;
    readonly conductor_temperature_c: Range;
    readonly terminal_temperature_basis_c: number;
    /** Explicit combined continuous-duty factor for these conditions. */
    readonly factor: number;
    readonly base_ampacity_a: number;
  }[];
}

const within = (value: number, { min, max }: Range) => min <= value && value <= max;

/** The underlying duty and the basis ownership stay independent from
 * resistance, short-time withstand and terminal ratings. A correction is
 * opt-in and applies only when one publication matches the installed scope. */
export function correctedConductorAmpacity(
  leg: Omit<ConductorLeg, 'length_m'>,
  authorized: (id: string) => boolean,
  ambient = leg.thermal?.ambient_c,
): number | undefined {
  const { thermal, conductor_temperature_c: temperature } = leg;
  if (!thermal) return;
  const correction = thermal.ampacity_correction;
  if (!correction) return thermal.ampacity_a;

  const { installed, publications } = correction;
  if (
    ambient !== thermal.ambient_c ||
    temperature === undefined ||
    temperature > installed.insulation_temperature_c ||
    !authorized(thermal.assumption_id)
  )
    return;
  const applicable = publications.filter(
    (row) =>
      row.base_ampacity_a === thermal.ampacity_a &&
      row.material === leg.material &&
      row.area_mm2 === leg.area_mm2 &&
      row.insulation_type === leg.insulation_type &&
      row.installation.environment === installed.environment &&
      row.installation.insulation_temperature_c === installed.insulation_temperature_c &&
      row.installation.current_carrying_conductors === installed.current_carrying_conductors &&
      row.routing === thermal.routing &&
      row.bundle_size === thermal.bundle_size &&
      row.terminal_temperature_basis_c === thermal.terminal_temperature_basis_c &&
      within(ambient, row.ambient_c) &&
      within(temperature, row.conductor_temperature_c),
  );
  const claim = applicable.length === 1 ? applicable[0] : undefined;
  if (
    claim &&
    authorized(claim.assumption_id) &&
    Number.isFinite(claim.factor) &&
    claim.factor > 0 &&
    claim.factor <= 1
  )
    return thermal.ampacity_a * claim.factor;
}

/** The selected rule has already established statutory circuit scope. Table
 * Note 2 is preserved in the dataset and belongs to the separate >=50 V rule. */
export function evaluateTable5Conductor(
  tableId: string,
  conductor: TableConductor,
  authorized: (id: string) => boolean,
) {
  const premises = conductor.witness;
  const result = (
    status: PassportStatus | 'out_of_scope',
    reason: string,
    base_a: number | null = null,
    factor: number | null = null,
  ) => ({
    id: conductor.id,
    table_id: tableId,
    status,
    reason,
    premises: premises ?? null,
    base_a,
    factor,
    corrected_a: base_a === null || factor === null ? null : base_a * factor,
  });
  if (tableId !== table.id) return result('unresolved', 'unknown_table_edition');
  if (!premises || !authorized(premises.assumption_id))
    return result('unresolved', 'installed_table_premise_unverified');
  if (premises.section_425 === 'excluded') return result('out_of_scope', 'section_425_exclusion');
  if (premises.section_425 !== 'applies')
    return result('unresolved', 'section_425_applicability_missing');
  if ((conductor.material && conductor.material !== 'copper') || premises.stranded === false)
    return result('blocked', 'section_425_requires_stranded_copper');
  if (
    conductor.material !== 'copper' ||
    premises.stranded !== true ||
    (conductor.parallel_count ?? 1) !== 1 ||
    !premises.awg ||
    !premises.routing ||
    premises.insulation_temperature_c === undefined
  )
    return result('unresolved', 'wire_construction_insulation_or_routing_missing');
  const minimum =
    premises.routing === 'separate' ? table.separate_minimum_awg : table.sheath_minimum_awg;
  if (Number(premises.awg) > minimum) return result('blocked', 'below_regulatory_minimum_gauge');
  if (premises.awg === '18' && premises.routing === 'multiconductor_sheath') {
    if (premises.exposed_extension_in === undefined)
      return result('unresolved', 'sheath_extension_missing');
    if (premises.exposed_extension_in > table.sheath_18_max_extension_in)
      return result('blocked', 'sheath_extension_exceeds_limit');
  }
  const column = table.temperature_c.indexOf(premises.insulation_temperature_c);
  const row = table.rows.find(([awg]) => awg === premises.awg);
  const base = row?.[column + 1];
  if (column < 0 || typeof base !== 'number')
    return result('unresolved', 'no_exact_gauge_temperature_row');
  // The base value is useful for §183.455 even when the separate
  // §183.425 engine-space correction remains unresolved.
  if (premises.engine_space === undefined)
    return result('unresolved', 'engine_space_status_missing', base);
  return result(
    'satisfied',
    'table_value_and_installed_correction',
    base,
    premises.engine_space ? table.engine_space_factors[column]! : 1,
  );
}
