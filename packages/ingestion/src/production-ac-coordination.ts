import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import { canonicalIdForIdentity } from './product-canonical-identity.js';
import type { QualifiedFactArtifact } from './production-contracts.js';

type Equipment = NonNullable<ComponentLibraryRecord['ac_equipment']>;
type Coordination = NonNullable<Equipment['inverter_coordination']>[number];
const id = '[a-z0-9][a-z0-9._-]*';
const pointId = new RegExp(`^${id}$`, 'i');
const label = new RegExp(`^ac coordination (${id}): (.+)$`, 'i');

export function acCoordinationGroup(fact: QualifiedFactArtifact) {
  const scope = label.exec(fact.metadata.source_label?.trim() ?? '');
  return (
    scope &&
    'coordination.' +
      scope[1].toLowerCase() +
      (scope[2].toLowerCase() === 'timed group service' ? '.timed' : '')
  );
}

export function composeAcCoordination(
  facts: readonly QualifiedFactArtifact[],
  owned: (fact: QualifiedFactArtifact) => boolean,
): Coordination[] | undefined {
  const configurations = new Map<string, Map<string, string>>();
  for (const fact of facts) {
    const found = label.exec(fact.metadata.source_label?.trim() ?? '');
    const raw = String(fact.metadata.raw_value).trim();
    const unit = fact.metadata.source_unit?.toLowerCase();
    if (!found || !raw || !owned(fact) || (unit && !raw.toLowerCase().endsWith(unit)))
      return undefined;
    const configuration = found[1].toLowerCase();
    const member = found[2].toLowerCase();
    const group = configurations.get(configuration) ?? new Map();
    if (group.has(member) && group.get(member) !== raw) return undefined;
    group.set(member, raw);
    configurations.set(configuration, group);
  }
  const reports = [...configurations]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, members]) => composeMember(members));
  return reports.every((report) => report !== undefined) ? reports : undefined;
}

function composeMember(rows: Map<string, string>): Coordination | undefined {
  const field = (name: string) => {
    const value = rows.get(name);
    rows.delete(name);
    return value;
  };
  const entity = (prefix: string) => {
    const manufacturer = field(prefix + 'manufacturer');
    const part = field(prefix + 'part number');
    if (!manufacturer || !part) return undefined;
    return canonicalIdForIdentity({ manufacturer, model: part, manufacturer_part_number: part });
  };
  const text = (key: string) => field(key)?.toLowerCase();
  const identifier = (key: string) => {
    const value = text(key);
    return value && pointId.test(value) ? value : undefined;
  };
  const amount = (key: string, unit: string) => {
    const value = /^(\d+(?:\.\d+)?)\s*(\S+)$/.exec(text(key) ?? '');
    const number = Number(value?.[1]);
    return value?.[2] === unit && Number.isFinite(number) ? number : undefined;
  };
  const role = text('role');
  const configuration_id = identifier('configuration designation');
  const arrangement = text('arrangement');
  const phase = amount('phase', 'degrees');
  const firmwares = field('compatible firmware revisions')
    ?.split(',')
    .map((item) => item.trim());
  const comm = entity('communication accessory ');
  const point = identifier('inverter communication point');
  const accessoryPoint = identifier('accessory communication point');
  const synchronization = text('synchronization');
  const unavailable = text('unavailable peer response');
  const watts = amount('maximum group real power', 'w');
  const apparent = amount('maximum group apparent power', 'va');
  const hasFraction = rows.has('common output share');
  const fraction = amount('common output share', '%');
  const hasVoltage = rows.has('common output voltage');
  const volts = amount('common output voltage', 'vac');
  const hasTimed = rows.has('timed group service');
  const timed = timedGroup(field('timed group service'));
  const peerLabels = new Set(
    [...rows.keys()].flatMap((key) => {
      const member = /^peer ([a-z0-9][a-z0-9._-]*) (?:manufacturer|part number)$/.exec(key);
      return member ? [member[1]] : [];
    }),
  );
  const peers = [...peerLabels].map((peer) => entity(`peer ${peer} `));
  if (
    !configuration_id ||
    (role !== 'primary' && role !== 'secondary') ||
    (arrangement !== 'opposed split phase' && arrangement !== 'same phase parallel') ||
    phase !== (arrangement === 'opposed split phase' && role === 'secondary' ? 180 : 0) ||
    !firmwares?.length ||
    !firmwares.every((name) => pointId.test(name)) ||
    new Set(firmwares).size !== firmwares.length ||
    !comm ||
    !point ||
    !accessoryPoint ||
    synchronization !== 'requires communication' ||
    unavailable !== 'group service unavailable' ||
    !watts ||
    !apparent ||
    (hasFraction && (!fraction || fraction > 100)) ||
    (hasVoltage && !volts) ||
    (hasTimed && !timed) ||
    !peers.length ||
    !peers.every((peer) => peer !== undefined) ||
    new Set(peers).size !== peers.length ||
    rows.size
  )
    return undefined;
  return {
    configuration_id,
    arrangement:
      arrangement === 'opposed split phase' ? 'opposed_split_phase' : 'same_phase_parallel',
    role,
    compatible_peer_component_ids: peers.sort(),
    firmware_ids: firmwares.sort(),
    communication_component_id: comm,
    communication_point_id: point,
    communication_accessory_point_id: accessoryPoint,
    phase_degrees: phase,
    synchronized_operation: 'requires_communication',
    unavailable_peer_response: 'no_qualified_group_service',
    maximum_group_w: watts,
    maximum_group_va: apparent,
    ...(fraction ? { common_output_fraction: fraction / 100 } : {}),
    ...(volts ? { common_output_voltage_v: volts } : {}),
    ...(timed ? { timed } : {}),
  };
}

function timedGroup(value: string | undefined): Coordination['timed'] {
  const match =
    /^([^;]+);\s*(\d+(?:\.\d+)?)\s*W,\s*(\d+(?:\.\d+)?)\s*VA for\s*(\d+(?:\.\d+)?)\s*s; minimum repeat interval\s*(\d+(?:\.\d+)?)\s*s$/i.exec(
      value ?? '',
    );
  if (!match) return undefined;
  const names = {
    'l1 to neutral': 'l1_neutral',
    'l2 to neutral': 'l2_neutral',
    'line to line': 'l1_l2',
  } as const;
  const pairs = match[1]
    .toLowerCase()
    .split(',')
    .map((pair) => names[pair.trim() as keyof typeof names]);
  const [maximum_group_w, maximum_group_va, duration_s, minimum_repeat_interval_s] = match
    .slice(2)
    .map(Number);
  if (
    !pairs.every((pair) => pair !== undefined) ||
    new Set(pairs).size !== pairs.length ||
    ![maximum_group_w, maximum_group_va, duration_s, minimum_repeat_interval_s].every(
      (number) => Number.isFinite(number) && number > 0,
    ) ||
    maximum_group_w > maximum_group_va
  )
    return undefined;
  return {
    load_connections: pairs,
    maximum_group_w,
    maximum_group_va,
    duration_s,
    minimum_repeat_interval_s,
  };
}
