import type { EngineeringProfile } from './engineering-profile.js';
import { sourceEvidenceOnly } from './source-grounded-draft.js';
import { sameEngineeringValue } from './engineering-value.js';
import { qualifyEngineeringProperty } from './qualified-engineering-properties.js';

const quantities = [
  ['voc_v', 'pv_voc'],
  ['vmp_v', 'pv_vmp'],
  ['isc_a', 'pv_isc'],
  ['imp_a', 'pv_imp'],
  ['pmax_w', 'pv_pmax'],
] as const;
const referenceValues = [
  ['reference_cell_c', 'reference_module_temperature', 'degC'],
  ['irradiance_w_m2', 'reference_irradiance', 'W/m2'],
  ['spectrum', 'reference_spectrum', 'text'],
] as const;

/** A value in a profile does not prove a particular test point. Require
 * its own source assertion and the three independent reference witnesses.
 * Preserve individual membership so no other property controls its use. */
export function authoredPvPoint(profile: EngineeringProfile) {
  const pv = profile.pv;
  const facts = profile.source_specification?.facts ?? [];
  const referenceBound = referenceValues.every(([key, quantity, unit]) => {
    const point = pv?.[key];
    return (
      !!point?.evidence_ids.length &&
      point.evidence_ids.every((id) =>
        facts.some(
          (f) =>
            f.id === id &&
            f.quantity === quantity &&
            f.normalized.unit === unit &&
            f.normalized.value === point.value &&
            !sourceEvidenceOnly(f) &&
            !f.conditions.length &&
            qualifyEngineeringProperty(f, 'functional-v1').typed,
        ),
      )
    );
  });
  const conditions = [
    { key: 'module_temperature_c', unit: 'degC', value: pv?.reference_cell_c?.value },
    { key: 'irradiance_w_m2', unit: 'W/m2', value: pv?.irradiance_w_m2?.value },
    { key: 'spectrum', unit: 'text', value: pv?.spectrum?.value },
  ];
  const bound = new Set(
    quantities.flatMap(([key, quantity]) => {
      const rating = pv?.[key];
      return referenceBound &&
        !!rating?.evidence_ids.length &&
        rating.evidence_ids.every((id) =>
          facts.some(
            (f) =>
              f.id === id &&
              f.quantity === quantity &&
              f.normalized.unit === rating.unit &&
              f.normalized.value === rating.value &&
              f.direction === 'output' &&
              (f.mode === 'pv_reference' || f.mode === 'all') &&
              !sourceEvidenceOnly(f) &&
              qualifyEngineeringProperty(f, 'functional-v1').typed &&
              f.conditions.every((c) => conditions.some((r) => sameEngineeringValue(r, c))),
          ),
        )
        ? [key]
        : [];
    }),
  );
  return {
    bound,
    referenceBound,
    sourceBound: bound.size === quantities.length,
    referenceIds: referenceValues.flatMap(([key]) => pv?.[key]?.evidence_ids ?? []),
  };
}
