import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import type { QualifiedFactArtifact } from './production-contracts.js';
import { composeLineNeutralResidual, lineResidualParts } from './production-ac-residual.js';

export const AC_CONNECTION_COMPOSITION_REVISION = 'production-ac-connection.v1';

type Equipment = NonNullable<ComponentLibraryRecord['ac_equipment']>;
type Transition = NonNullable<Equipment['transition_service']>[number];
type ConnectionService = Pick<
  Equipment,
  'bond_relationship_id' | 'switched_neutral' | 'reverse_feed_isolation' | 'transition_service'
>;
type PublishedConnections = ConnectionService & {
  residual?: Equipment['residual'];
  line2Residual?: Equipment['residual'];
};

export function acConnectionIsBound(
  equipment: Equipment,
  structure: Pick<
    ComponentLibraryRecord,
    | 'switching'
    | 'conductive_relationships'
    | 'physical_connection_model'
    | 'power_paths'
    | 'connection_points'
  >,
) {
  const { switching, conductive_relationships, physical_connection_model, power_paths } = structure;
  const configurations = new Map(switching?.configurations.map((item) => [item.id, item]));
  const contacts = new Set(conductive_relationships?.map(({ id }) => id));
  if (!Object.keys(equipment.contact_operating_ranges ?? {}).every((id) => contacts.has(id)))
    return false;
  if (
    equipment.inverter_coordination?.some(
      ({ communication_point_id }) =>
        !structure.connection_points?.some(
          (point) =>
            point.id === communication_point_id && point.connection_kind === 'mating_connector',
        ),
    )
  )
    return false;
  const split = equipment.split_phase;
  if (split) {
    const ports = new Set(Object.values(equipment.ports));
    const points = new Map(structure.connection_points?.map((item) => [item.id, item]));
    if (
      !Object.entries(split.terminals).every(
        ([port, assignments]) =>
          ports.has(port) &&
          Object.values(assignments).every(
            (point) =>
              points.has(point) &&
              (points.get(point)?.port_id === port ||
                physical_connection_model?.groups.some(
                  ({ port_id, terminal_ids }) => port_id === port && terminal_ids.includes(point),
                )),
          ),
      ) ||
      !Object.keys(split.port_operating_applications ?? {}).every((port) =>
        Object.hasOwn(split.terminals, port),
      ) ||
      !Object.keys(split.contact_operating_applications ?? {}).every((id) => contacts.has(id)) ||
      split.common_trip?.some((id) => !contacts.has(id)) ||
      (split.residual &&
        (!split.residual.conductor_points.every((id) =>
          Object.values(split.terminals).some((assignments) =>
            Object.entries(assignments).some(
              ([role, point]) => role !== 'protective_earth' && point === id,
            ),
          ),
        ) ||
          !split.residual.relationship_ids.every((id) => contacts.has(id)))) ||
      (split.timed_inversion &&
        (!equipment.inversion?.timed ||
          split.supply?.connection !== 'split_phase' ||
          !equipment.ports.output ||
          !split.terminals[equipment.ports.output]?.ac_line_2)) ||
      (split.passthrough &&
        (!equipment.passthrough ||
          !equipment.ports.input ||
          !equipment.ports.output ||
          !split.terminals[equipment.ports.input]?.ac_line_2 ||
          !split.terminals[equipment.ports.output]?.ac_line_2 ||
          split.passthrough.inverter_isolation?.some(
            (row) =>
              equipment.mode_configurations?.[row.mode] !== row.configuration_id ||
              !configurations.has(row.configuration_id) ||
              equipment.inversion?.path_id !== row.inversion_path_id ||
              !power_paths?.some(({ id }) => id === row.inversion_path_id),
          )))
    )
      return false;
  }
  if (
    (equipment.power_assist?.split_phase || equipment.power_assist?.timed_split_phase) &&
    (!split ||
      !equipment.ports.input ||
      !equipment.ports.output ||
      !split.terminals[equipment.ports.input]?.ac_line_2 ||
      !split.terminals[equipment.ports.output]?.ac_line_2)
  )
    return false;
  if (
    equipment.power_assist?.timed_split_phase &&
    (!equipment.inversion?.timed || !equipment.inversion.timed_dc)
  )
    return false;
  const faultBlocking = equipment.power_assist?.input_fault_isolation;
  if (faultBlocking && !faultBlocking.relationship_ids.every((id) => contacts.has(id)))
    return false;
  for (const [line, residual] of [
    ['ac_line', equipment.residual],
    ['ac_line_2', split?.line_2_residual],
  ] as const) {
    if (!residual) continue;
    const application = residual.application;
    if (
      !application ||
      !contacts.has(residual.relationship_id) ||
      !contacts.has(application.neutral_relationship_id)
    )
      return false;
    const terminal = (point: string, conductor: string) =>
      Object.values(split?.terminals ?? {}).some(
        (mapping) => mapping[conductor as keyof typeof mapping] === point,
      ) ||
      (conductor !== 'ac_line_2' &&
        physical_connection_model?.terminals.some(
          (item) => item.point_id === point && item.conductor === conductor,
        ));
    if (
      !terminal(application.line_point_id, line) ||
      !terminal(application.neutral_point_id, 'ac_neutral')
    )
      return false;
  }
  if (equipment.bond_relationship_id) {
    const bond = conductive_relationships?.find(({ id }) => id === equipment.bond_relationship_id);
    const terminals = new Map(
      physical_connection_model?.terminals.map(({ point_id, conductor }) => [point_id, conductor]),
    );
    const legs = bond?.participants
      .filter(({ kind }) => kind === 'connection_point')
      .map(({ id }) => terminals.get(id));
    if (legs?.length !== 2 || !legs.includes('ac_neutral') || !legs.includes('protective_earth'))
      return false;
  }
  if (
    (equipment.switched_neutral !== undefined || equipment.reverse_feed_isolation) &&
    (!configurations.size || !equipment.mode_configurations)
  )
    return false;
  return (equipment.transition_service ?? []).every((item) => {
    const automatic = item.automatic_control;
    const off = automatic && configurations.get(automatic.open_configuration);
    return (
      configurations.has(item.from_configuration) &&
      configurations.has(item.to_configuration) &&
      equipment.mode_configurations?.[item.from] === item.from_configuration &&
      equipment.mode_configurations?.[item.to] === item.to_configuration &&
      (!automatic ||
        (off &&
          off.active_relationship_ids.length === 0 &&
          equipment.mode_configurations?.off === automatic.open_configuration &&
          equipment.inversion?.path_id === automatic.inversion_path_id &&
          power_paths?.some(({ id }) => id === automatic.inversion_path_id)))
    );
  });
}

const identifier = /^[a-z0-9][a-z0-9._-]*$/i;
const simpleLabel =
  /^ac connection service: (bond relationship|neutral switching|reverse feed isolation)$/i;
const transitionLabel = /^ac transition ([a-z0-9][a-z0-9._-]*): (.+)$/i;
const sourceLabel = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';

export function acConnectionGroup(fact: QualifiedFactArtifact) {
  const label = sourceLabel(fact);
  const residual = lineResidualParts(fact);
  if (residual) return 'ac.residual.' + residual.line;
  const simple = simpleLabel.exec(label)?.[1].toLowerCase();
  const transition = transitionLabel.exec(label)?.[1].toLowerCase();
  return simple ?? (transition ? `transition.${transition}` : undefined);
}

export function composeAcConnection(
  facts: readonly QualifiedFactArtifact[],
  sourceRef: string,
  allowed: (fact: QualifiedFactArtifact) => boolean,
  scopedCarry = false,
): PublishedConnections | undefined {
  const result: PublishedConnections = {};
  for (const [line, member] of [
    ['l1', 'residual'],
    ['l2', 'line2Residual'],
  ] as const) {
    const rows = facts.filter((fact) => lineResidualParts(fact)?.line === line);
    if (!rows.length) continue;
    const residual = composeLineNeutralResidual(rows, sourceRef, allowed, scopedCarry);
    if (!residual) return undefined;
    Object.assign(result, { [member]: residual });
  }
  const transitions = new Map<string, Map<string, string>>();
  const used = new Set<string>();
  for (const fact of facts.filter((item) => !lineResidualParts(item))) {
    const label = sourceLabel(fact);
    const simple = simpleLabel.exec(label)?.[1].toLowerCase();
    const transition = transitionLabel.exec(label);
    const value = String(fact.metadata.raw_value).trim().toLowerCase();
    if (
      !allowed(fact) ||
      !value ||
      (fact.metadata.source_unit && !value.endsWith(fact.metadata.source_unit.toLowerCase()))
    )
      return undefined;
    if (simple) {
      if (used.has(simple)) return undefined;
      used.add(simple);
      if (simple === 'bond relationship' && identifier.test(value))
        Object.assign(result, { bond_relationship_id: value });
      else if (
        simple === 'neutral switching' &&
        /^(?:switched|solid neutral|unswitched|continuous neutral)$/.test(value)
      )
        Object.assign(result, { switched_neutral: value === 'switched' });
      else if (
        simple === 'reverse feed isolation' &&
        /^(?:positive isolation between sources|prevents reverse feeding between sources)$/.test(
          value,
        )
      )
        Object.assign(result, { reverse_feed_isolation: 'confirmed' });
      else return undefined;
    } else if (transition) {
      const key = transition[1].toLowerCase();
      const part = transition[2].toLowerCase();
      const fields = transitions.get(key) ?? new Map<string, string>();
      if (fields.has(part)) return undefined;
      fields.set(part, value);
      transitions.set(key, fields);
    } else return undefined;
  }
  if (!transitions.size) return result;
  const publications = [...transitions]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, members]) => composeTransition(members));
  if (!publications.every((item) => item !== undefined)) return undefined;
  const keys = new Set(
    publications.map(({ from, to, activation }) => `${from}/${to}/${activation}`),
  );
  if (keys.size !== publications.length) return undefined;
  return { ...result, transition_service: publications };
}

function composeTransition(members: ReadonlyMap<string, string>): Transition | undefined {
  const source = (label: string): Transition['from'] | undefined => {
    const value = members.get(label);
    if (value === 'shore' || value === 'shore utility' || value === 'utility inlet') return 'shore';
    if (value === 'generator' || value === 'genset') return 'generator';
    if (value === 'inverter' || value === 'battery inverter') return 'inverter';
  };
  const id = (label: string) => {
    const value = members.get(label);
    return value && identifier.test(value) ? value : undefined;
  };
  const from = source('prior source');
  const to = source('next source');
  const fromConfiguration = id('prior position');
  const toConfiguration = id('next position');
  const switching = members.get('contact sequence');
  const time = /^(\d+(?:\.\d+)?)\s*ms$/.exec(members.get('maximum interruption') ?? '');
  const maximumInterruption = time && Number(time[1]);
  if (
    !from ||
    !to ||
    from === to ||
    !fromConfiguration ||
    !toConfiguration ||
    fromConfiguration === toConfiguration ||
    maximumInterruption === null ||
    !Number.isFinite(maximumInterruption) ||
    !/^(?:break.before.make|opens before closing)$/.test(switching ?? '')
  )
    return undefined;
  const base = {
    from,
    to,
    from_configuration: fromConfiguration,
    to_configuration: toConfiguration,
    maximum_interruption_ms: maximumInterruption,
    switching: 'break_before_make' as const,
  };
  const activation = members.get('activation');
  const scheduled = activation === 'scheduled' || activation === 'operator initiated';
  if (scheduled) {
    // The exact seven standalone source members establish scheduled service.
    // Extra claims must have a defined consumer before they can be composed.
    if (members.size !== 7) return undefined;
    return { ...base, activation: 'scheduled' };
  }
  const open = id('all-open position');
  const path = id('inverter path');
  if (
    (activation !== 'automatic on source loss' &&
      activation !== 'automatic after selected feed fails') ||
    from === 'inverter' ||
    to !== 'inverter' ||
    !open ||
    [fromConfiguration, toConfiguration].includes(open) ||
    !path ||
    members.get('inverter output during transfer') !== 'physically open' ||
    members.get('readiness') !== 'battery and inverter ready' ||
    members.get('restoration') !== 'explicit selection' ||
    members.size !== 12
  )
    return undefined;
  return {
    ...base,
    activation: 'automatic_on_source_loss',
    automatic_control: {
      trigger: 'selected_external_source_lost',
      open_configuration: open,
      inversion_path_id: path,
      inverter_separation: 'physical_open_inverter_output',
      readiness: 'battery_and_inverter_ready',
      restoration: 'explicit_selection',
    },
  };
}
