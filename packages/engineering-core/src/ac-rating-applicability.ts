import type { AcDesignRequirements, AcEquipmentProfile } from './ac-design-contracts.js';
import type { ComponentLibraryRange, ComponentLibraryRecord } from './component-library.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { coversAcRange } from './ac-design-operating.js';
import { statusOf } from './nominal-domain-semantics.js';
import {
  publishedAmbientApplicability,
  publishedRatingApplicability,
  type PublishedAmbientConditions,
} from './published-rating-applicability.js';

type Range = ComponentLibraryRange;
export type AcElectricalRange = { voltage_v: Range; frequency_hz: Range };
type AcContactRating = NonNullable<AcEquipmentProfile['contact_operating_ranges']>[string];
export const acPredicate = (value: boolean | undefined): PassportStatus =>
  value === undefined ? 'unresolved' : value ? 'satisfied' : 'blocked';

export function acRange(value: Range | number | null | undefined): Range | undefined {
  return typeof value === 'number' ? { min: value, max: value } : (value ?? undefined);
}

export function acOperatingRangeStatus(
  actual: AcElectricalRange | undefined,
  voltage: Range | undefined,
  frequency: Range | undefined,
  conditions?: readonly string[],
) {
  return statusOf([
    acPredicate(
      actual && voltage
        ? coversAcRange(voltage, actual.voltage_v) && actual.voltage_v.min > 0
        : undefined,
    ),
    acPredicate(actual && frequency ? coversAcRange(frequency, actual.frequency_hz) : undefined),
    conditions?.length ? 'unresolved' : 'satisfied',
  ]);
}

/** The published voltage and frequency cover both contact duties. A source
 * may attach a further condition to the sustained or timed assertion alone. */
export function acContactRatingAt(
  row: AcContactRating | undefined,
  actual: AcElectricalRange | undefined,
  ambient: number | undefined,
  equipment: PublishedAmbientConditions | undefined,
) {
  if (!row) return;
  const electrical = publishedRatingApplicability([
    { dimension: 'voltage_v', published: row.voltage_v, operating: actual?.voltage_v },
    { dimension: 'frequency_hz', published: row.frequency_hz, operating: actual?.frequency_hz },
  ]);
  const continuous = publishedAmbientApplicability(
    [equipment, row, row.attribute_conditions?.continuous_a],
    ambient,
    true,
  );
  const transient =
    row.service_transient &&
    publishedAmbientApplicability(
      [equipment, row, row.attribute_conditions?.service_transient],
      ambient,
      true,
    );
  return {
    electrical,
    continuous,
    transient,
    continuous_a:
      electrical.status === 'applicable' && continuous.status === 'applicable'
        ? row.continuous_a
        : undefined,
    service_transient:
      electrical.status === 'applicable' && transient?.status === 'applicable'
        ? row.service_transient
        : undefined,
  };
}

export function acResidualStatus(
  installation: AcDesignRequirements['installation'],
  record: ComponentLibraryRecord,
  profile: AcEquipmentProfile | undefined,
  line: { relationship_id: string; input_point_id: string } | undefined,
  neutral:
    { point_id: string; relationship_ids: readonly string[]; connected: boolean } | undefined,
  running: AcElectricalRange | undefined,
  duty_a: number,
  peSeparated: boolean | undefined,
  environment?: { readonly ambient_c?: number },
) {
  if (installation.branch_residual_protection !== 'required')
    return installation.branch_residual_protection === 'not_required' ? 'satisfied' : 'unresolved';
  const residual = profile?.residual;
  const row = residual?.application;
  const test = installation.residual_trip;
  const owns =
    !!residual?.source_ref_ids.length &&
    residual.source_ref_ids.every((id) => record.source_refs?.some((ref) => ref.id === id));
  if (!residual || !owns) return 'unresolved';
  const identity = acPredicate(
    line
      ? residual.protective_function === 'residual_current' &&
          residual.relationship_id === line.relationship_id
      : undefined,
  );
  if (!row) return statusOf([identity, 'unresolved']);
  const applicability = acOperatingRangeStatus(
    running,
    row.voltage_v,
    row.frequency_hz,
    row.additional_conditions,
  );
  const currentKnown =
    !environment ||
    (applicability === 'satisfied' &&
      publishedAmbientApplicability(
        [profile, row, row.continuous_conditions],
        environment.ambient_c,
        false,
      ).status === 'applicable');
  return statusOf([
    identity,
    applicability,
    acPredicate(currentKnown ? duty_a <= row.continuous_a : undefined),
    acPredicate(peSeparated),
    acPredicate(
      line && neutral
        ? row.sensing === 'differential_line_neutral' &&
            row.line_point_id === line.input_point_id &&
            row.neutral_point_id === neutral.point_id &&
            neutral.relationship_ids.includes(row.neutral_relationship_id) &&
            neutral.connected
        : undefined,
    ),
    acPredicate(
      installation.residual_limit_ma === undefined
        ? undefined
        : residual.maximum_trip_current_ma <= installation.residual_limit_ma,
    ),
    acPredicate(
      test
        ? row.test_waveform === test.waveform &&
            coversAcRange(row.test_current_ma, test.test_current_ma) &&
            row.maximum_trip_s <= test.maximum_trip_s
        : undefined,
    ),
  ]);
}
