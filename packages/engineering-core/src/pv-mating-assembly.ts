import type { ComponentConnectionPoint, ComponentLibraryRecord } from './component-library.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import type { ConductorLeg, Termination } from './installed-circuit.js';
import { statusOf } from './nominal-domain-semantics.js';
import {
  publishedAmbientApplicability,
  type PublishedAmbientConditions,
} from './published-rating-applicability.js';

type Range = { readonly min: number; readonly max: number };
type Conductor = 'positive' | 'negative';

export interface DcMatingInterface {
  readonly source_ref_id: string;
  /** Exact published interface identity and explicitly supported mates. A
   * connector family or mechanical resemblance gives no mating authority. */
  readonly interface_id: string;
  readonly accepted_mate_interface_ids?: readonly string[];
  readonly conductor: Conductor;
  readonly working_voltage_v?: number;
  readonly continuous_a?: number;
  readonly withstand_a2s?: number;
  readonly ambient_c?: Range;
  readonly maximum_conductor_temperature_c?: number;
  readonly additional_conditions?: readonly string[];
  readonly attribute_conditions?: Readonly<Partial<Record<MatingDuty, PublishedAmbientConditions>>>;
}

type MatingDuty =
  'working_voltage_v' | 'continuous_a' | 'withstand_a2s' | 'maximum_conductor_temperature_c';

export interface PreterminatedDcCable {
  readonly source_ref_id: string;
  readonly end_point_ids: readonly [string, string];
  /** Published factory lead with one field-terminable tail and one keyed end. */
  readonly field_end?: { readonly point_id: string; readonly conductor: Conductor };
  readonly length_m: number;
  readonly area_mm2: number;
  readonly material: string;
  readonly insulation_type: string;
}

export interface FittedDcCableAssembly {
  readonly instance_id: string;
  readonly from_point_id: string;
  readonly to_point_id: string;
}

const verdict = (v: boolean | undefined): PassportStatus =>
  v === undefined ? 'unresolved' : v ? 'satisfied' : 'blocked';
const owns = (record: ComponentLibraryRecord, id: string) =>
  record.source_refs?.some(
    (ref) =>
      ref.id === id &&
      typeof ref.content_hash === 'string' &&
      /^sha256:[a-f0-9]{64}$/.test(ref.content_hash),
  );
export const matingPoint = (
  record: ComponentLibraryRecord,
  point: ComponentConnectionPoint | undefined,
) =>
  point?.connection_kind === 'mating_connector' &&
  point.dc_mating &&
  owns(record, point.dc_mating.source_ref_id)
    ? point.dc_mating
    : undefined;

export function pvMates(
  a: DcMatingInterface | undefined,
  b: DcMatingInterface | undefined,
  polarity: Termination['conductor'],
): PassportStatus {
  if (!a || !b) return 'unresolved';
  return statusOf([
    verdict(a.conductor === polarity && b.conductor === polarity),
    verdict(a.accepted_mate_interface_ids?.includes(b.interface_id)),
    verdict(b.accepted_mate_interface_ids?.includes(a.interface_id)),
  ]);
}

/** The scheduled cable leg must describe the same physical assembly whose
 * published ends mate with the equipment. No field termination is inferred. */
export function pvCableAssemblyFit(
  record: ComponentLibraryRecord,
  fitted: Omit<FittedDcCableAssembly, 'instance_id'>,
  leg: ConductorLeg,
): PassportStatus {
  const assembly = record.preterminated_dc_cable;
  if (!assembly || !owns(record, assembly.source_ref_id)) return 'unresolved';
  return verdict(
    fitted.from_point_id !== fitted.to_point_id &&
      assembly.end_point_ids.includes(fitted.from_point_id) &&
      assembly.end_point_ids.includes(fitted.to_point_id) &&
      (!assembly.field_end || assembly.end_point_ids.includes(assembly.field_end.point_id)) &&
      assembly.length_m === leg.length_m &&
      assembly.area_mm2 === leg.area_mm2 &&
      assembly.material === leg.material &&
      assembly.insulation_type === leg.insulation_type &&
      (leg.parallel_count ?? 1) === 1,
  );
}

export function pvCableEndFit(
  record: ComponentLibraryRecord,
  pointId: string | undefined,
  equipment: ComponentConnectionPoint | undefined,
  equipmentInterface: DcMatingInterface | undefined,
  cableInterface: DcMatingInterface | undefined,
  polarity: Termination['conductor'],
  allowFieldEnd: boolean,
): PassportStatus {
  const factory = record.preterminated_dc_cable;
  const field = factory?.field_end;
  if (allowFieldEnd && factory && field && field.point_id === pointId) {
    if (!owns(record, factory.source_ref_id)) return 'unresolved';
    const tail = record.connection_points?.find(({ id }) => id === field.point_id);
    if (!tail) return 'unresolved';
    if (tail.connection_kind === 'mating_connector' || tail.dc_mating) return 'blocked';
    return statusOf([
      verdict(field.conductor === polarity),
      verdict(
        equipment?.connection_kind
          ? equipment.connection_kind === 'field_conductor_terminal'
          : undefined,
      ),
    ]);
  }
  return pvMates(equipmentInterface, cableInterface, polarity);
}

export function pvMatingDuty(
  subject: DcMatingInterface | undefined,
  voltage: number | undefined,
  current: number | undefined,
  ambient: number,
  leg: ConductorLeg,
  fault: { energy_a2s: number | undefined } | undefined,
): PassportStatus {
  if (!subject) return 'unresolved';
  return statusOf([
    verdict(subject.additional_conditions?.length ? undefined : true),
    verdict(
      voltage === undefined || subject.working_voltage_v === undefined
        ? undefined
        : voltage <= subject.working_voltage_v,
    ),
    verdict(
      current === undefined || subject.continuous_a === undefined
        ? undefined
        : current <= subject.continuous_a,
    ),
    verdict(
      subject.ambient_c
        ? ambient >= subject.ambient_c.min && ambient <= subject.ambient_c.max
        : undefined,
    ),
    verdict(
      leg.conductor_temperature_c === undefined ||
        subject.maximum_conductor_temperature_c === undefined
        ? undefined
        : leg.conductor_temperature_c <= subject.maximum_conductor_temperature_c,
    ),
    ...(fault
      ? [
          verdict(
            fault.energy_a2s === undefined || subject.withstand_a2s === undefined
              ? undefined
              : fault.energy_a2s <= subject.withstand_a2s,
          ),
        ]
      : []),
  ]);
}

/** Keyed mating and compatibility are independent of this operating duty.
 * An ambient-limited current must not erase a separately published voltage
 * restriction or supply an unproved fault-withstand value. */
export function applicablePvMatingDuty(
  subject: DcMatingInterface | undefined,
  voltage: number | undefined,
  current: number | undefined,
  ambient: number | undefined,
  leg: ConductorLeg,
  fault: { energy_a2s: number | undefined } | undefined,
) {
  const compare = (attribute: MatingDuty, actual: number | undefined) => {
    const rating = subject?.[attribute];
    const scope =
      rating === undefined
        ? undefined
        : publishedAmbientApplicability(
            [subject, subject?.attribute_conditions?.[attribute]],
            ambient,
            attribute === 'continuous_a' || attribute === 'withstand_a2s',
          );
    return {
      attribute,
      actual: actual ?? null,
      limit: rating ?? null,
      scope: scope ?? null,
      status: verdict(
        scope?.status === 'applicable' && actual !== undefined && rating !== undefined
          ? actual <= rating
          : undefined,
      ),
    };
  };
  const checks = [
    compare('working_voltage_v', voltage),
    compare('continuous_a', current),
    compare('maximum_conductor_temperature_c', leg.conductor_temperature_c),
    ...(fault ? [compare('withstand_a2s', fault.energy_a2s)] : []),
  ];
  return { checks, status: statusOf(checks.map(({ status }) => status)) };
}
