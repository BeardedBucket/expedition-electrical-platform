import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import { protectiveQuantity, protectiveRange } from './production-fuse-application.js';
import type { QualifiedFactArtifact } from './production-contracts.js';

type Port = NonNullable<ComponentLibraryRecord['ports']>[number];
type Envelope = NonNullable<Port['circuit_operating_envelopes']>[number];
const name = '[a-z0-9][a-z0-9._-]*';
const label = new RegExp(`^(ac|dc) operating service (${name}) at port (${name}): (.+)$`, 'i');
const identifier = new RegExp(`^${name}$`, 'i');
const rawOf = (fact: QualifiedFactArtifact) => String(fact.metadata.raw_value).trim();

export function circuitEnvelopeMember(fact: QualifiedFactArtifact) {
  const found = label.exec(fact.metadata.source_label?.trim() ?? '')?.slice(1);
  if (!found) return undefined;
  const [domain, id, port, member] = found.map((item) => item.toLowerCase());
  return { domain, id, port, member, group: [domain, port, id].join('/') };
}

/** An installed circuit uses delivered capability or actual load demand at a
 * named port. The receiving absolute ceiling alone conveys no minimum draw.
 * Each optional operating mode, setting and conversion remains explicit.
 */
export function composeCircuitEnvelopes(
  facts: readonly QualifiedFactArtifact[],
  ports: readonly Pick<Port, 'id' | 'domain' | 'direction'>[],
  source: (fact: QualifiedFactArtifact) => string,
  owned: (fact: QualifiedFactArtifact) => boolean,
) {
  const groups = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of facts) {
    const scope = circuitEnvelopeMember(fact);
    if (!scope || !owned(fact)) return undefined;
    groups.set(scope.group, [...(groups.get(scope.group) ?? []), fact]);
  }
  const envelopes = new Map<string, Envelope[]>();
  for (const [, rows] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const point = circuitEnvelopeMember(rows[0])!;
    const port = ports.find(({ id, domain }) => id === point.port && domain === point.domain);
    if (!port) return undefined;
    const composed = composeEnvelope(rows, source(rows[0]), point, port);
    if (!composed) return undefined;
    envelopes.set(point.port, [...(envelopes.get(point.port) ?? []), composed]);
  }
  return envelopes;
}

function composeEnvelope(
  rows: readonly QualifiedFactArtifact[],
  source: string,
  scope: NonNullable<ReturnType<typeof circuitEnvelopeMember>>,
  port: Pick<Port, 'domain' | 'direction'>,
): Envelope | undefined {
  const fields = new Map<string, QualifiedFactArtifact>();
  for (const row of rows) {
    const { member } = circuitEnvelopeMember(row)!;
    const prior = fields.get(member);
    if (
      prior &&
      (rawOf(prior) !== rawOf(row) || prior.metadata.source_unit !== row.metadata.source_unit)
    )
      return undefined;
    fields.set(member, row);
  }
  const text = (key: string) => {
    const observation = fields.get(key);
    fields.delete(key);
    return observation && !observation.metadata.source_unit
      ? rawOf(observation).toLowerCase()
      : undefined;
  };
  const amount = (key: string, unit: string) => {
    const observation = fields.get(key);
    fields.delete(key);
    return observation && protectiveQuantity(observation, unit);
  };
  const requiredUnit = scope.domain === 'dc' ? 'vdc' : 'vac';
  const voltage = fields.get('operating voltage');
  const voltage_v = voltage && protectiveRange(voltage, requiredUnit, Number.MIN_VALUE);
  fields.delete('operating voltage');
  const duty = text('service type');
  const use =
    duty === 'supplies the circuit'
      ? 'source'
      : duty === 'draws from the circuit'
        ? 'load'
        : undefined;
  const continuous_a = amount('continuous current', 'a');
  const continuous_w = amount('continuous power', 'w');
  const maximum_acceptance_a = amount('maximum receiving current', 'a');
  const minimum_pf = amount('minimum power factor', 'pf');
  const mode = text('applicable operating mode');
  const power_path_id = text('power path');
  const setting = text('enforceable current setting');
  const settingRange =
    setting && /^([a-z0-9][a-z0-9._-]*): (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) a$/.exec(setting);
  const conversion = text('conversion load basis');
  const conversionBound =
    conversion &&
    /^output service ([a-z0-9][a-z0-9._-]*); minimum efficiency (\d+(?:\.\d+)?)\s*%$/.exec(
      conversion,
    );
  const transient = text('timed service');
  const timed =
    transient &&
    /^(startup|single event|intermittent|repeating): (\d+(?:\.\d+)?)\s*a for (\d+(?:\.\d+)?)\s*s(?:; minimum repeat interval (\d+(?:\.\d+)?)\s*s)?$/.exec(
      transient,
    );
  const supplied = new Set(rows.map((row) => circuitEnvelopeMember(row)!.member));
  const settingMin = Number(settingRange?.[2]);
  const settingMax = Number(settingRange?.[3]);
  const efficiency = Number(conversionBound?.[2]) / 100;
  const timedCurrent = Number(timed?.[2]);
  const timedDuration = Number(timed?.[3]);
  const timedInterval = timed?.[4] !== undefined ? Number(timed[4]) : undefined;
  if (
    fields.size ||
    !use ||
    !voltage_v ||
    (use === 'source' && port.direction === 'input') ||
    (use === 'load' && port.direction === 'output') ||
    (!continuous_a && !continuous_w && !maximum_acceptance_a && !conversionBound) ||
    (supplied.has('continuous current') && !continuous_a) ||
    (supplied.has('continuous power') && !continuous_w) ||
    (supplied.has('maximum receiving current') &&
      (!maximum_acceptance_a || use !== 'load' || port.domain !== 'dc')) ||
    (supplied.has('minimum power factor') &&
      (!minimum_pf || minimum_pf > 1 || port.domain !== 'ac')) ||
    (supplied.has('applicable operating mode') && (!mode || !identifier.test(mode))) ||
    (supplied.has('power path') && (!power_path_id || !identifier.test(power_path_id))) ||
    (supplied.has('enforceable current setting') &&
      (!settingRange ||
        !Number.isFinite(settingMax) ||
        settingMax <= 0 ||
        settingMin > settingMax)) ||
    (supplied.has('conversion load basis') &&
      (!conversionBound ||
        use !== 'load' ||
        !power_path_id ||
        !(efficiency > 0 && efficiency <= 1))) ||
    (supplied.has('timed service') &&
      (!timed ||
        !Number.isFinite(timedCurrent) ||
        timedCurrent <= 0 ||
        !Number.isFinite(timedDuration) ||
        timedDuration <= 0 ||
        (timedInterval !== undefined &&
          (!Number.isFinite(timedInterval) ||
            timedInterval <= timedDuration ||
            timed[1] === 'single event'))))
  )
    return undefined;
  const timedKind =
    timed?.[1] === 'single event' ? 'single_event' : (timed?.[1] as Envelope['timed_kind']);
  return {
    id: scope.id,
    use,
    voltage_v,
    source_ref_ids: [source],
    ...(continuous_a ? { continuous_a } : {}),
    ...(continuous_w ? { continuous_w } : {}),
    ...(maximum_acceptance_a ? { maximum_acceptance_a } : {}),
    ...(minimum_pf ? { minimum_pf } : {}),
    ...(mode ? { mode } : {}),
    ...(power_path_id ? { power_path_id } : {}),
    ...(settingRange
      ? { enforced_setting: { id: settingRange[1], min_a: settingMin, max_a: settingMax } }
      : {}),
    ...(conversionBound
      ? { conversion: { output_envelope_id: conversionBound[1], minimum_efficiency: efficiency } }
      : {}),
    ...(timed
      ? {
          timed_a: timedCurrent,
          timed_duration_s: timedDuration,
          timed_kind: timedKind,
          ...(timedInterval === undefined ? {} : { timed_minimum_interval_s: timedInterval }),
        }
      : {}),
  };
}
