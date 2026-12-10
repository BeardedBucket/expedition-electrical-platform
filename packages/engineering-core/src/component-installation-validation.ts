import type { ComponentLibraryRange, ComponentLibraryRecord } from './component-library.js';

export function installationPublicationErrors(record: ComponentLibraryRecord): string[] {
  const publication = record.installation_requirements;
  if (!publication) return [];
  const errors: string[] = [];
  const duplicate = <T>(rows: readonly T[] | undefined, key: (row: T) => string, path: string) => {
    if (rows && new Set(rows.map(key)).size !== rows.length)
      errors.push('installation_requirements.' + path + ' contains a duplicate identity');
  };
  const ordered = (range: ComponentLibraryRange | undefined, path: string) => {
    if (range && range.min > range.max)
      errors.push('installation_requirements.' + path + ' is reversed');
  };
  if (publication.source_ref_ids.some((id) => !record.source_refs?.some((ref) => ref.id === id)))
    errors.push('installation_requirements must identify source evidence owned by this product');
  duplicate(publication.mounting?.orientations, ({ id }) => id, 'mounting.orientations');
  for (const orientation of publication.mounting?.orientations ?? [])
    duplicate(
      orientation.clearances,
      ({ id }) => id,
      'mounting.orientations.' + orientation.id + '.clearances',
    );
  duplicate(publication.terminations, ({ point_id }) => point_id, 'terminations');
  for (const terminal of publication.terminations ?? []) {
    const point = record.connection_points?.find(({ id }) => id === terminal.point_id);
    if (!point)
      errors.push(
        'installation_requirements.terminations names an unknown connection point: ' +
          terminal.point_id,
      );
    // A keyed mating face can have a distinct application from the published
    // termination rating. Keep the rating, even when the molded mating face
    // has no field torque. A field terminal must not claim both conditions.
    if (
      point?.termination_rating?.torque_nm &&
      point.connection_kind !== 'mating_connector' &&
      terminal.torque_applicability === 'not_applicable'
    )
      errors.push(
        'installation_requirements.terminations conflicts with published torque at ' +
          terminal.point_id,
      );
    duplicate(
      terminal.required_fasteners,
      ({ id }) => id,
      'terminations.' + terminal.point_id + '.required_fasteners',
    );
  }
  duplicate(publication.required_parts, ({ id }) => id, 'required_parts');
  duplicate(publication.kit?.contents, ({ id }) => id, 'kit.contents');
  duplicate(publication.settings, ({ id }) => id, 'settings');
  for (const { id, setting, factory_default } of publication.settings ?? []) {
    if (setting.kind === 'range') {
      ordered(setting.range, 'settings.' + id + '.setting.range');
      if (
        factory_default !== undefined &&
        (typeof factory_default !== 'number' ||
          factory_default < setting.range.min ||
          factory_default > setting.range.max)
      )
        errors.push(
          'installation_requirements.settings has a factory value outside the published range: ' +
            id,
        );
    } else if (factory_default !== undefined && !setting.values.includes(factory_default)) {
      errors.push(
        'installation_requirements.settings has a factory value outside the published choices: ' +
          id,
      );
    }
  }
  const thermal = publication.thermal;
  if (thermal && thermal !== 'not_applicable') {
    ordered(thermal.operating_ambient_c, 'thermal.operating_ambient_c');
    ordered(thermal.storage_ambient_c, 'thermal.storage_ambient_c');
    duplicate(thermal.heat_rejection, ({ mode_id }) => mode_id, 'thermal.heat_rejection');
    for (const row of thermal.output_limits ?? [])
      ordered(row.ambient_c, 'thermal.output_limits.ambient_c');
  }
  return errors;
}
