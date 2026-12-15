import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import type { QualifiedFactArtifact } from './production-contracts.js';

type Equipment = NonNullable<ComponentLibraryRecord['ac_equipment']>;
type SplitPhase = NonNullable<Equipment['split_phase']>;
type Terminals = SplitPhase['terminals'][string];
type PhaseApplication = NonNullable<SplitPhase['port_operating_applications']>[string][number];
const id = '[a-z0-9][a-z0-9._-]*';
const identifier = new RegExp(`^${id}$`, 'i');
const terminalLabel = new RegExp(
  `^split ac port (${id}): (line 1|line 2|neutral|protective earth) terminal$`,
  'i',
);
const supplyLabel =
  /^split ac supply: (connection|phase relationship|line-to-line voltage|line 1 current|line 2 current|neutral current)$/i;
const pairLabel = new RegExp(
  `^split ac (port|contact) (${id}) pair (l1 to neutral|l2 to neutral|line to line): (voltage|frequency)$`,
  'i',
);
const tripLabel = /^split ac common trip: tripped relationships$/i;
const label = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';
const conductors = {
  'line 1': 'ac_line',
  'line 2': 'ac_line_2',
  neutral: 'ac_neutral',
  'protective earth': 'protective_earth',
} as const;
const connections = {
  'l1 to neutral': 'l1_neutral',
  'l2 to neutral': 'l2_neutral',
  'line to line': 'l1_l2',
} as const;

export function splitPhaseObservationGroup(fact: QualifiedFactArtifact) {
  const name = label(fact);
  const terminal = terminalLabel.exec(name);
  if (terminal) return 'split.terminals';
  if (supplyLabel.test(name)) return 'split.supply';
  if (tripLabel.test(name)) return 'split.common-trip';
  const pair = pairLabel.exec(name);
  if (pair) return 'split.' + pair.slice(1, 4).join('.').toLowerCase();
}

export function composeSplitPhase(
  facts: readonly QualifiedFactArtifact[],
  owned: (fact: QualifiedFactArtifact) => boolean,
): SplitPhase | undefined {
  if (!facts.length) return undefined;
  const terminals: Record<string, Terminals> = {};
  const supply = new Map<string, string>();
  const portApplications: Record<string, PhaseApplication[]> = {};
  const contactApplications: Record<string, PhaseApplication[]> = {};
  const pairs = new Map<
    string,
    {
      signals: Map<string, string>;
      kind: 'port' | 'contact';
      id: string;
      connection: PhaseApplication['connection'];
    }
  >();
  let commonTrip: SplitPhase['common_trip'];
  for (const fact of facts) {
    const name = label(fact);
    const value = String(fact.metadata.raw_value).trim().toLowerCase();
    const unit = fact.metadata.source_unit?.toLowerCase();
    if (!owned(fact) || !value || (unit && !value.endsWith(unit))) return undefined;
    const terminal = terminalLabel.exec(name);
    const source = supplyLabel.exec(name);
    const pair = pairLabel.exec(name);
    if (terminal) {
      if (unit || !identifier.test(value)) return undefined;
      const [, port, role] = terminal.map((part) => part.toLowerCase());
      const conductor = conductors[role as keyof typeof conductors];
      const points = terminals[port] ?? {};
      if (points[conductor] !== undefined || Object.values(points).includes(value))
        return undefined;
      terminals[port] = { ...points, [conductor]: value };
    } else if (source) {
      const key = source[1].toLowerCase();
      if (supply.has(key)) return undefined;
      supply.set(key, value);
    } else if (pair) {
      const [, kind, pointId, pairOf, member] = pair.map((part) => part.toLowerCase());
      const connection = connections[pairOf as keyof typeof connections];
      const key = kind + '.' + pointId + '.' + connection;
      const scope = pairs.get(key) ?? {
        signals: new Map<string, string>(),
        kind: kind as 'port' | 'contact',
        id: pointId,
        connection,
      };
      if (scope.signals.has(member)) return undefined;
      scope.signals.set(member, value);
      pairs.set(key, scope);
    } else if (tripLabel.test(name)) {
      const [first, second, ...rest] = value.split(',').map((item) => item.trim());
      if (
        unit ||
        commonTrip ||
        !first ||
        !second ||
        rest.length ||
        !identifier.test(first) ||
        !identifier.test(second) ||
        first === second
      )
        return undefined;
      commonTrip = [first, second];
    } else return undefined;
  }
  if (!Object.keys(terminals).length) return undefined;
  const supplyEnvelope = supply.size ? composeSupply(supply) : undefined;
  if (supply.size && !supplyEnvelope) return undefined;
  for (const [, { signals, id: pointId, connection, kind }] of [...pairs].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const voltage_v = range(signals.get('voltage'), 'vac');
    const frequency_hz = range(signals.get('frequency'), 'hz');
    if (!voltage_v || !frequency_hz) return undefined;
    const target = kind === 'port' ? portApplications : contactApplications;
    (target[pointId] ??= []).push({ connection, voltage_v, frequency_hz });
  }
  return {
    terminals,
    ...(supplyEnvelope ? { supply: supplyEnvelope } : {}),
    ...(commonTrip ? { common_trip: commonTrip } : {}),
    ...(Object.keys(portApplications).length
      ? { port_operating_applications: portApplications }
      : {}),
    ...(Object.keys(contactApplications).length
      ? { contact_operating_applications: contactApplications }
      : {}),
  };
}

function range(raw: string | undefined, unit: string) {
  const match = /^(\d+(?:\.\d+)?)\s*(?:to|–)\s*(\d+(?:\.\d+)?)\s*(\S+)$/i.exec(raw ?? '');
  const min = Number(match?.[1]);
  const max = Number(match?.[2]);
  return match?.[3] === unit &&
    Number.isFinite(min) &&
    Number.isFinite(max) &&
    min > 0 &&
    max >= min
    ? { min, max }
    : undefined;
}

function composeSupply(rows: ReadonlyMap<string, string>): SplitPhase['supply'] {
  const current = (name: string) => {
    const value = Number(/^(\d+(?:\.\d+)?)\s*A\s+RMS$/i.exec(rows.get(name) ?? '')?.[1]);
    return Number.isFinite(value) && value > 0 ? value : undefined;
  };
  const l1_a = current('line 1 current');
  const neutral_a = current('neutral current');
  if (!l1_a || !neutral_a) return undefined;
  const connection = rows.get('connection');
  if ((connection === 'line 1 only' || connection === 'single line and neutral') && rows.size === 3)
    return { connection: 'l1_only', l1_a, neutral_a };
  const phase = Number(
    /^(\d+(?:\.\d+)?)\s*(?:°|degrees)$/.exec(rows.get('phase relationship') ?? '')?.[1],
  );
  const line_to_line_v = range(rows.get('line-to-line voltage'), 'vac');
  const l2_a = current('line 2 current');
  if (connection !== 'split phase' || phase !== 180 || !line_to_line_v || !l2_a || rows.size !== 6)
    return undefined;
  return {
    connection: 'split_phase',
    phase_angle_degrees: phase,
    line_to_line_v,
    l1_a,
    l2_a,
    neutral_a,
  };
}
