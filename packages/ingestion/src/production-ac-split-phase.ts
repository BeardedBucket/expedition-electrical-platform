import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import type { QualifiedFactArtifact } from './production-contracts.js';
import { readAcCarryScope } from './production-ac-residual.js';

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
const residualLabel = /^split ac differential protection: (.+)$/i;
const timedInverterLabel = /^split ac inverter: timed line duty$/i;
const bypassRatingLabel =
  /^split ac pass-through: (external sources|service|input line limits|bypass line limits|output line limits)$/i;
const bypassIsolationLabel = /^split ac pass-through: (shore|generator) inverter isolation$/i;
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
  if (residualLabel.test(name)) return 'split.residual';
  if (timedInverterLabel.test(name)) return 'split.timed-inversion';
  if (bypassRatingLabel.test(name)) return 'split.passthrough';
  const bypassIsolation = bypassIsolationLabel.exec(name);
  if (bypassIsolation) return 'split.passthrough.' + bypassIsolation[1].toLowerCase();
  const pair = pairLabel.exec(name);
  if (pair) return 'split.' + pair.slice(1, 4).join('.').toLowerCase();
}

export function composeSplitPhase(
  facts: readonly QualifiedFactArtifact[],
  owned: (fact: QualifiedFactArtifact) => boolean,
  scopedCarry = false,
): SplitPhase | undefined {
  if (!facts.length) return undefined;
  const terminals: Record<string, Terminals> = {};
  const supply = new Map<string, string>();
  const differential = new Map<string, string>();
  const bypassRatings = new Map<string, string>();
  const bypassIsolation: NonNullable<
    NonNullable<SplitPhase['passthrough']>['inverter_isolation']
  >[number][] = [];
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
  let timedInversion: SplitPhase['timed_inversion'];
  for (const fact of facts) {
    const name = label(fact);
    const value = String(fact.metadata.raw_value).trim().toLowerCase();
    const unit = fact.metadata.source_unit?.toLowerCase();
    if (!owned(fact) || !value || (unit && !value.endsWith(unit))) return undefined;
    const terminal = terminalLabel.exec(name);
    const source = supplyLabel.exec(name);
    const pair = pairLabel.exec(name);
    const residual = residualLabel.exec(name);
    const bypass = bypassRatingLabel.exec(name);
    const isolated = bypassIsolationLabel.exec(name);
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
    } else if (residual) {
      const member = residual[1].toLowerCase();
      if (differential.has(member)) return undefined;
      differential.set(member, value);
    } else if (bypass) {
      const member = bypass[1].toLowerCase();
      if (unit || bypassRatings.has(member)) return undefined;
      bypassRatings.set(member, value);
    } else if (isolated) {
      const mode = isolated[1].toLowerCase() as 'shore' | 'generator';
      const separation = new RegExp(
        `^configuration (${id}) physically opens the inverter output on path (${id})$`,
        'i',
      ).exec(value);
      if (unit || !separation || bypassIsolation.some((item) => item.mode === mode))
        return undefined;
      bypassIsolation.push({
        mode,
        configuration_id: separation[1],
        inversion_path_id: separation[2],
        separation: 'physical_open_inverter_output',
      });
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
    } else if (timedInverterLabel.test(name)) {
      const match =
        /^(\d+(?:\.\d+)?)\s*a rms on line 1; (\d+(?:\.\d+)?)\s*a rms on line 2; (\d+(?:\.\d+)?)\s*a rms on neutral for (\d+(?:\.\d+)?)\s*s; minimum repeat interval (\d+(?:\.\d+)?)\s*s$/i.exec(
          value,
        );
      if (!match || unit || timedInversion) return undefined;
      const [l1_a, l2_a, neutral_a, duration_s, minimum_repeat_interval_s] = match
        .slice(1)
        .map(Number);
      if (
        ![l1_a, l2_a, neutral_a, duration_s, minimum_repeat_interval_s].every(
          (number) => Number.isFinite(number) && number > 0,
        ) ||
        minimum_repeat_interval_s <= duration_s
      )
        return undefined;
      timedInversion = { l1_a, l2_a, neutral_a, duration_s, minimum_repeat_interval_s };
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
  const residual = differential.size ? composeSplitResidual(differential, scopedCarry) : undefined;
  if (differential.size && !residual) return undefined;
  const passthrough = bypassRatings.size
    ? composeBypassRatings(bypassRatings, bypassIsolation)
    : undefined;
  if ((bypassRatings.size || bypassIsolation.length) && !passthrough) return undefined;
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
    ...(residual ? { residual } : {}),
    ...(timedInversion ? { timed_inversion: timedInversion } : {}),
    ...(passthrough ? { passthrough } : {}),
    ...(Object.keys(portApplications).length
      ? { port_operating_applications: portApplications }
      : {}),
    ...(Object.keys(contactApplications).length
      ? { contact_operating_applications: contactApplications }
      : {}),
  };
}

/** A contact rating, neutral rating and aggregate rating own distinct limits.
 * A publication separately anchors an isolated inverter to the exact mode and
 * mechanical configuration before the fitted fault consumer can omit it. */
function composeBypassRatings(
  values: ReadonlyMap<string, string>,
  isolation: NonNullable<NonNullable<SplitPhase['passthrough']>['inverter_isolation']>,
): SplitPhase['passthrough'] {
  const external = values.get('external sources')?.split(/\s*(?:,|\band\b)\s*/);
  const service = values.get('service');
  const input = composePhaseLineLimits(values.get('input line limits'));
  const bypass = composePhaseLineLimits(values.get('bypass line limits'));
  const output = composePhaseLineLimits(values.get('output line limits'));
  if (
    !external?.length ||
    !external.every(
      (name): name is 'shore' | 'generator' => name === 'shore' || name === 'generator',
    ) ||
    new Set(external).size !== external.length ||
    !isolation.every(({ mode }) => external.includes(mode)) ||
    (service !== 'split phase only' && service !== 'split phase or line 1 only') ||
    !input ||
    !bypass ||
    !output
  )
    return undefined;
  return {
    external_sources: external.sort(),
    service: service === 'split phase only' ? 'split_phase' : 'split_phase_or_l1',
    input,
    bypass,
    output,
    ...(isolation.length
      ? { inverter_isolation: [...isolation].sort((a, b) => a.mode.localeCompare(b.mode)) }
      : {}),
  };
}

export function composePhaseLineLimits(raw: string | undefined) {
  const match =
    /^(\d+(?:\.\d+)?)\s*A RMS on line 1;\s*(\d+(?:\.\d+)?)\s*A RMS on line 2;\s*(\d+(?:\.\d+)?)\s*A RMS on neutral$/i.exec(
      raw ?? '',
    );
  if (!match) return undefined;
  const [l1_a, l2_a, neutral_a] = match.slice(1).map(Number);
  return [l1_a, l2_a, neutral_a].every((value) => Number.isFinite(value) && value > 0)
    ? { l1_a, l2_a, neutral_a }
    : undefined;
}

function composeSplitResidual(
  rows: ReadonlyMap<string, string>,
  scopedCarry: boolean,
): SplitPhase['residual'] {
  const sensing = rows.get('sensor wiring');
  const mode =
    sensing === 'differential on both live lines'
      ? 'differential_two_lines'
      : sensing === 'differential on both live lines and neutral'
        ? 'differential_two_lines_neutral'
        : undefined;
  const count = mode === 'differential_two_lines' ? 2 : 3;
  const names = (key: string) => {
    const items = rows
      .get(key)
      ?.split(',')
      .map((entry) => entry.trim());
    return items?.length === count &&
      new Set(items).size === count &&
      items.every((entry) => identifier.test(entry))
      ? items
      : undefined;
  };
  const amount = (key: string, unit: string) => {
    const value = Number(
      new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*${unit}$`, 'i').exec(rows.get(key) ?? '')?.[1],
    );
    return Number.isFinite(value) && value > 0 ? value : undefined;
  };
  const conductor_points = names('sensed terminals');
  const relationship_ids = names('opened contacts');
  const voltage_v = range(rows.get('operating voltage'), 'vac');
  const frequency_hz = range(rows.get('operating frequency'), 'hz');
  const test_current_ma = range(rows.get('test current window'), 'ma');
  const carrying = readAcCarryScope(rows.get('continuous current') ?? '', scopedCarry);
  const continuous_a = Number(/^(\d+(?:\.\d+)?)\s*A RMS$/i.exec(carrying?.text ?? '')?.[1]);
  const maximum_trip_current_ma = amount('maximum trip current', 'mA');
  const maximum_trip_s = amount('maximum trip time', 's');
  if (
    rows.size !== 10 ||
    !mode ||
    rows.get('test waveform') !== 'sinusoidal ac' ||
    !conductor_points ||
    !relationship_ids ||
    !voltage_v ||
    !frequency_hz ||
    !test_current_ma ||
    !Number.isFinite(continuous_a) ||
    continuous_a <= 0 ||
    !maximum_trip_current_ma ||
    !maximum_trip_s
  )
    return undefined;
  return {
    sensing: mode,
    conductor_points,
    relationship_ids,
    test_waveform: 'sinusoidal_ac',
    test_current_ma,
    maximum_trip_current_ma,
    maximum_trip_s,
    voltage_v,
    frequency_hz,
    continuous_a,
    ...(carrying?.ambient ? { continuous_conditions: { ambient_c: carrying.ambient } } : {}),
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
