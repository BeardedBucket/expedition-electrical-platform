import type { ComponentLibraryRecord } from './component-library.js';
import type { FunctionalEngineeringUse } from './engineering-functions.js';
/** Select the exact active function for a canonical physical power path. Multiple
 * functions sharing one device are not interchangeable, and two active uses do
 * not create two devices. An explicit path still has to match its declared mode. */
export function functionalUseSupportsPath(
  u: FunctionalEngineeringUse,
  record: ComponentLibraryRecord,
  pathId: string,
): boolean {
  const modeFunction = record.engineering_profile?.functional_model?.functions.find(
    (f) => f.id === u.function_id,
  );
  // A reviewed controller load output can support a nameplate comparison
  // without a declaration of any internal path feeding it.
  if (modeFunction?.kind === 'charge_controller' && u.mode === 'load_output') return false;
  if (modeFunction && 'operating_modes' in modeFunction && modeFunction.operating_modes?.length)
    return modeFunction.operating_modes.some(
      (m) => m.path_id === pathId && m.id === u.mode && m.direction === u.direction,
    );
  const path = record.power_paths?.find((p) => p.id === pathId),
    cap = record.capabilities?.find((c) => c.id === path?.capability_id);
  if (
    record.engineering_profile?.source_specification?.assertion_basis &&
    modeFunction?.kind === 'charge_controller'
  ) {
    const source = modeFunction.interfaces.find((entry) => entry.port_id === path?.from_port);
    if (source?.source_mode)
      return (
        source.source_mode === u.mode ||
        (['charge', 'charging'].includes(source.source_mode) &&
          ['charge', 'charging'].includes(u.mode ?? ''))
      );
  }
  return cap?.type === 'inversion'
    ? ['inversion', 'inverting'].includes(u.mode ?? '')
    : cap?.type === 'ac_transfer'
      ? u.mode === 'bypass'
      : cap?.type === 'charging'
        ? ['charge', 'charging'].includes(u.mode ?? '')
        : cap?.type === 'dc_to_dc_conversion'
          ? ['dc_conversion', 'conversion'].includes(u.mode ?? '')
          : true;
}
/** Optional exact path IDs opt in to mode-specific path disambiguation. Legacy
 * single-use point traces retain their original reconstruction; ordinary mode
 * predicates still reject unsupported legacy operations. */
export function functionalUsesForPath<T extends FunctionalEngineeringUse>(
  uses: readonly T[],
  record: ComponentLibraryRecord,
  pathId: string,
): T[] {
  return uses.filter(
    (u) =>
      (u.power_path_id === undefined &&
        !(
          u.mode === 'load_output' &&
          record.engineering_profile?.functional_model?.functions.some(
            (f) => f.id === u.function_id && f.kind === 'charge_controller',
          )
        )) ||
      (u.power_path_id === pathId && functionalUseSupportsPath(u, record, pathId)),
  );
}
