import type {
  AcCoordinationPublication,
  AcOperatingState,
  InstalledAcSystem,
} from './ac-design-contracts.js';
import { qualifiedAcProfile } from './ac-design-fitting.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import { statusOf } from './nominal-domain-semantics.js';

export const coordinatedInverterIds = ['ac.inverter', 'ac.inverter.secondary'] as const;
export const coordinationLinkId = 'ac.coordination-link';

export function qualifyAcCoordination(
  system: Pick<InstalledAcSystem, 'requirements' | 'equipment' | 'coordination_link'>,
  point: AcOperatingState,
  catalog: ReadonlyMap<string, ComponentLibraryRecord>,
) {
  const required = system.requirements.coordinated_inverters;
  if (!required) return;
  const fitted = (id: string) =>
    catalog.get(system.equipment.find(({ instance_id }) => instance_id === id)?.component_id ?? '');
  const harness = fitted(coordinationLinkId);
  const first = fitted(coordinatedInverterIds[0]);
  const second = fitted(coordinatedInverterIds[1]);
  const state = point.coordination;
  const status = (value: boolean | undefined): PassportStatus =>
    value === undefined ? 'unresolved' : value ? 'satisfied' : 'blocked';
  function publication(
    record: ComponentLibraryRecord | undefined,
    peer: ComponentLibraryRecord | undefined,
    slot: 'primary' | 'secondary',
  ) {
    const profile = qualifiedAcProfile(record);
    const reports = profile?.inverter_coordination?.filter(
      (row) => row.configuration_id === required!.configuration_id && row.role === slot,
    );
    const authority = reports?.length === 1 ? reports[0] : undefined;
    if (!authority || !record || !peer) return { status: status(reports ? false : undefined) };
    const fixed = required![slot].component_id;
    const qualified = status(
      authority.arrangement === required!.arrangement &&
        authority.compatible_peer_component_ids.includes(peer.id) &&
        authority.firmware_ids.includes(required![slot].firmware_id) &&
        authority.communication_component_id === required!.communication_component_id &&
        authority.synchronized_operation === 'requires_communication' &&
        authority.unavailable_peer_response === 'no_qualified_group_service' &&
        record.connection_points?.some(({ id }) => id === authority.communication_point_id) &&
        (!fixed || record.id === fixed),
    );
    return { status: qualified, authority, profile };
  }
  const primary = publication(first, second, 'primary');
  const secondary = publication(second, first, 'secondary');
  const link = system.coordination_link;
  const publications = [primary.authority, secondary.authority];
  const linkFit =
    link &&
    link.equipment_id === coordinationLinkId &&
    link.connections.length === 2 &&
    new Set(link.connections.map(({ accessory_point_id }) => accessory_point_id)).size === 2 &&
    coordinatedInverterIds.every((id, index) => {
      const proposed = link.connections.find((row) => row.inverter_instance_id === id);
      const published = publications[index];
      return (
        published &&
        proposed &&
        proposed.inverter_point_id === published.communication_point_id &&
        proposed.accessory_point_id === published.communication_accessory_point_id &&
        harness?.connection_points?.some(({ id }) => id === proposed.accessory_point_id)
      );
    });
  const admission = statusOf([
    status(linkFit),
    primary.status,
    secondary.status,
    status(
      harness &&
        harness.id === required.communication_component_id &&
        hasCurrentCanonicalVerification(harness),
    ),
    status(
      state
        ? state.communication === 'available' &&
            state.primary === 'available' &&
            state.secondary === 'available'
        : undefined,
    ),
    status(
      primary.authority && secondary.authority
        ? primary.authority.phase_degrees === 0 &&
            secondary.authority.phase_degrees ===
              (required.arrangement === 'opposed_split_phase' ? 180 : 0)
        : undefined,
    ),
  ]);
  const common = (key: 'maximum_group_w' | 'maximum_group_va') =>
    primary.authority && secondary.authority
      ? Math.min(primary.authority[key], secondary.authority[key])
      : undefined;
  const fractions = [primary.authority, secondary.authority].map(
    (row: AcCoordinationPublication | undefined) => row?.common_output_fraction,
  );
  return {
    status: admission,
    primary,
    secondary,
    maximum_group_w: common('maximum_group_w'),
    maximum_group_va: common('maximum_group_va'),
    fractions,
    communication: harness?.id ?? null,
  };
}
