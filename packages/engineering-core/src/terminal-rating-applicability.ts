import type { ComponentConnectionPoint, ComponentLibraryRecord } from './component-library.js';
import type { WholeSystemEvaluationInput } from './engineering-passport-contracts.js';
import type { TerminalAttribute, TerminalRating } from './installed-circuit.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { canUseEngineeringPath } from './evaluation-authority.js';
import { publishedAmbientApplicability } from './published-rating-applicability.js';

export const terminalRatingBasis = 'terminal-rating-applicability.v1' as const;

const attributes = [
  'domain',
  'working_voltage_v',
  'materials',
  'area_mm2',
  'insulation_types',
  'torque_nm',
  'mating_family',
  'rating_temperature_c',
  'maximum_temperature_c',
  'continuous_a',
  'service_transient',
  'withstand_a2s',
] as const satisfies readonly TerminalAttribute[];

const electricalDuty = (attribute: TerminalAttribute) =>
  attribute === 'continuous_a' ||
  attribute === 'service_transient' ||
  attribute === 'withstand_a2s';

export function terminalExpectedDomain(
  record: ComponentLibraryRecord,
  point?: ComponentConnectionPoint,
) {
  if (!point?.port_id) return;
  const domain = record.ports?.find(({ id }) => id === point.port_id)?.domain;
  return domain === 'dc' || domain === 'ac' ? domain : undefined;
}

export const ownsTerminalSources = (record: ComponentLibraryRecord, refs: readonly string[]) =>
  refs.length > 0 && refs.every((id) => record.source_refs?.some((source) => source.id === id));

/** Retain the historical row interpretation only on exact replay paths. */
export function legacyTerminalRow(record: ComponentLibraryRecord, row?: TerminalRating) {
  return row &&
    !row.additional_conditions?.length &&
    ownsTerminalSources(record, row.source_ref_ids) &&
    Object.values(row.attribute_source_ref_ids ?? {}).every((refs) =>
      ownsTerminalSources(record, refs),
    )
    ? row
    : undefined;
}

/** A condition inherits the authority of its assertion. A row-wide restriction
 * still applies to all its attributes, even when they have separate citations. */
export function applicableTerminalRating(
  record: ComponentLibraryRecord,
  row: TerminalRating | undefined,
  ambient: number | undefined,
  canUse: (attribute: TerminalAttribute) => boolean,
  expectedDomain?: TerminalRating['domain'],
) {
  if (!row || !ownsTerminalSources(record, row.source_ref_ids)) return;
  const scope = attributes
    .filter((attribute) => row[attribute] !== undefined)
    .map((attribute) => {
      const refs = row.attribute_source_ref_ids?.[attribute] ?? row.source_ref_ids;
      if (!ownsTerminalSources(record, refs) || !canUse(attribute))
        return { attribute, status: 'unverified' as const, conditions: [] };
      if (
        row.domain &&
        expectedDomain &&
        row.domain !== expectedDomain &&
        (electricalDuty(attribute) || attribute === 'working_voltage_v')
      )
        return { attribute, status: 'outside_scope' as const, conditions: [] };
      const local = attribute === 'domain' ? undefined : row.attribute_conditions?.[attribute];
      const scope = publishedAmbientApplicability([row, local], ambient, electricalDuty(attribute));
      return { attribute, status: scope.status, conditions: scope.evidence } as const;
    });
  const applicable = scope.filter(({ status }) => status === 'applicable');
  const rating: TerminalRating = {
    source_ref_ids: row.source_ref_ids,
    ...Object.fromEntries(applicable.map(({ attribute }) => [attribute, row[attribute]])),
  };
  return { rating, scope };
}

// Select in current admission. Exact reconstruction uses the selector in the
// retained input instead of applying today's interpretation to an old result.
export function currentTerminalRatingInput(
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
): WholeSystemEvaluationInput {
  const { installation, power_topology: topology } = input.architecture;
  if (topology.terminal_rating_basis) return input;
  if (
    !topology.installed_circuits?.length &&
    !topology.fitted_conductors?.length &&
    !topology.ac_system &&
    !topology.pv_array &&
    !topology.pv_arrays?.length &&
    !topology.storage_assembly &&
    !topology.source_protection
  )
    return input;
  const installed = new Set(
    installation.component_instances?.map(({ component_id }) => component_id),
  );
  if (!catalog.some((record) => installed.has(record.id) && hasTerminalRating(record)))
    return input;
  return {
    ...input,
    architecture: {
      ...input.architecture,
      power_topology: { ...topology, terminal_rating_basis: terminalRatingBasis },
    },
  };
}

export const hasTerminalRating = (record: ComponentLibraryRecord) =>
  record.connection_points?.some(
    ({ termination_rating, dc_mating }) =>
      termination_rating !== undefined || dc_mating !== undefined,
  ) ||
  record.circuit_protection?.kind === 'fuse_holder' ||
  (record.circuit_protection?.kind !== undefined &&
    record.circuit_protection.applications.some(
      ({ rating_environment_basis }) => !!rating_environment_basis,
    )) ||
  Object.keys(record.ac_equipment?.contact_operating_ranges ?? {}).length > 0 ||
  !!record.ac_equipment?.residual?.application?.continuous_conditions ||
  !!record.ac_equipment?.split_phase?.line_2_residual?.application?.continuous_conditions ||
  !!record.ac_equipment?.split_phase?.residual?.continuous_conditions;

export type TerminalRatingResolver = (
  record: ComponentLibraryRecord,
  point: ComponentConnectionPoint | undefined,
  ambient: number | undefined,
) => TerminalRating | undefined;

export const designTerminalRating: TerminalRatingResolver = (record, point, ambient) => {
  if (!point || !canUseEngineeringPath(record, `connection_points.${point.id}`)) return;
  return applicableTerminalRating(
    record,
    point.termination_rating,
    ambient,
    () => true,
    terminalExpectedDomain(record, point),
  )?.rating;
};

export function installedTerminalRating(
  context: InstalledSystemContext,
  record: ComponentLibraryRecord,
  point: ComponentConnectionPoint | undefined,
  ambient: number | undefined,
): TerminalRating | undefined {
  if (!point) return;
  return context.currentTerminalRatings
    ? context.qualifyTerminal(
        record,
        `connection_points.${point.id}.termination_rating`,
        point.termination_rating,
        ambient,
      )?.rating
    : legacyTerminalRow(record, point.termination_rating);
}
