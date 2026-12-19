import {
  checkTimeCurrentConsistency,
  protectionEnvironmentBasis,
  type ComponentLibraryRecord,
} from '@expedition/engineering-core';
import { protectiveQuantity, protectiveRange } from './production-fuse-application.js';
import { deterministicSerialize, type QualifiedFactArtifact } from './production-contracts.js';
import { readTimeCurrentSections } from './production-time-current-source.js';

export const BREAKER_COMPOSITION_REVISION = 'production-breaker-application.v1';

const identifier = /^[a-z0-9][a-z0-9._-]*$/i;
const topology = /^circuit breaker ([a-z0-9][a-z0-9._-]*): protected relationship$/i;
const application = /^(ac|dc) breaker application ([a-z0-9][a-z0-9._-]*): (.+)$/i;
const label = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';
const raw = (fact: QualifiedFactArtifact) => String(fact.metadata.raw_value).trim();
export const isBreakerTopology = (fact: QualifiedFactArtifact) => topology.test(label(fact));
export const breakerApplicationMember = (fact: QualifiedFactArtifact) => {
  const match = application.exec(label(fact));
  if (!match) return undefined;
  const [, domain, group, member] = match;
  return { group: domain.toLowerCase() + '/' + group.toLowerCase(), member: member.toLowerCase() };
};
export const isBreakerApplication = (fact: QualifiedFactArtifact) =>
  breakerApplicationMember(fact) !== undefined;

type IsOwned = (fact: QualifiedFactArtifact) => boolean;
type InterruptingApplication = Exclude<
  NonNullable<ComponentLibraryRecord['circuit_protection']>,
  { kind: 'fuse_holder' }
>['applications'][number];

export function composeBreakerTopology(facts: readonly QualifiedFactArtifact[], owned: IsOwned) {
  if (!facts.length) return undefined;
  const members = new Map<string, string>();
  for (const fact of facts) {
    const id = topology.exec(label(fact))?.[1].toLowerCase();
    const contact = raw(fact).toLowerCase();
    if (
      !id ||
      !owned(fact) ||
      fact.metadata.source_unit ||
      !identifier.test(contact) ||
      (members.has(id) && members.get(id) !== contact)
    )
      return undefined;
    members.set(id, contact);
  }
  return {
    instances: [...members]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, relationship]) => ({
        id,
        function: 'overcurrent' as const,
        application: 'external_circuit' as const,
        target: { kind: 'conductive_relationship' as const, id: relationship },
      })),
  };
}

export function composeBreakerApplication(
  facts: readonly QualifiedFactArtifact[],
  sourceRef: string,
  owned: IsOwned,
  allowUnstatedAmbient = false,
): ComponentLibraryRecord['circuit_protection'] {
  const relationships = composeBreakerTopology(facts.filter(isBreakerTopology), owned);
  if (!relationships?.instances.length) return undefined;
  const groups = new Map<string, Map<string, QualifiedFactArtifact>>();
  for (const fact of facts.filter(isBreakerApplication)) {
    const { group, member } = breakerApplicationMember(fact)!;
    const collected = groups.get(group) ?? new Map<string, QualifiedFactArtifact>();
    const prior = collected.get(member);
    if (
      !owned(fact) ||
      (prior && deterministicSerialize(prior.metadata) !== deterministicSerialize(fact.metadata))
    )
      return undefined;
    collected.set(member, fact);
    groups.set(group, collected);
  }
  // A two-line, one-phase application has one rated pole per line. The
  // canonical protection ID identifies the published reference pole, while
  // the separate topology and common-trip fields establish both opened
  // contacts. The reference must come from the same rated publication.
  const anchors = [...groups.values()].map((members) => {
    const fact = members.get('rating reference pole');
    members.delete('rating reference pole');
    return fact && !fact.metadata.source_unit
      ? raw(fact).toLowerCase()
      : !fact && relationships.instances.length === 1
        ? relationships.instances[0].id
        : undefined;
  });
  const [anchor] = anchors;
  if (
    !anchor ||
    !anchors.every((id) => id === anchor) ||
    !relationships.instances.some(({ id }) => id === anchor)
  )
    return undefined;
  const applications = [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, set]) =>
      applicationFor(key.startsWith('ac/') ? 'ac' : 'dc', set, sourceRef, allowUnstatedAmbient),
    );
  if (!applications.length || !applications.every((item) => item !== undefined)) return undefined;
  return {
    kind: 'breaker',
    protection_id: anchor,
    applications,
  } satisfies ComponentLibraryRecord['circuit_protection'];
}

function applicationFor(
  domain: 'dc' | 'ac',
  members: Map<string, QualifiedFactArtifact>,
  sourceRef: string,
  allowUnstatedAmbient: boolean,
): InterruptingApplication | undefined {
  const take = (key: string) => {
    const entry = members.get(key);
    members.delete(key);
    return entry;
  };
  const text = (key: string) => {
    const fact = take(key);
    return fact && !fact.metadata.source_unit ? raw(fact) : undefined;
  };
  const quantity = (key: string, unit: string) => {
    const fact = take(key);
    return fact && protectiveQuantity(fact, unit);
  };
  const range = (key: string, unit: string, floor = Number.MIN_VALUE) => {
    const fact = take(key);
    return fact && protectiveRange(fact, unit, floor);
  };
  const voltageUnit = domain === 'dc' ? 'vdc' : 'vac';
  const hasAmbient = members.has('operating ambient');
  const ambient = range('operating ambient', '°c', -Infinity);
  const working = quantity('working voltage', voltageUnit);
  const continuous = quantity('continuous current', 'a');
  const hasNominal = members.has('nominal overcurrent rating');
  const nominal = quantity('nominal overcurrent rating', 'a');
  const standard = text('standard');
  const use = text('application use')?.toLowerCase();
  const direction = text('feed direction')?.toLowerCase();
  const polarity = text('line polarity')?.toLowerCase();
  const line = text('line port')?.toLowerCase();
  const poles = Number(text('series poles'));
  const phases = domain === 'ac' ? Number(text('phases')) : undefined;
  const frequency = domain === 'ac' ? range('frequency', 'hz') : undefined;
  const fault = (purpose: string) => {
    const prospective_a = range(purpose + ' prospective current', 'a');
    const voltage_v = range(purpose + ' voltage', voltageUnit);
    if (!prospective_a || !voltage_v) return undefined;
    if (domain === 'dc') {
      const dc_time_constant_ms = range(purpose + ' dc time constant', 'ms', 0);
      return dc_time_constant_ms ? { prospective_a, voltage_v, dc_time_constant_ms } : undefined;
    }
    const ac_power_factor = range(purpose + ' power factor', 'pf');
    const dynamics = text(purpose + ' test basis')?.toLowerCase();
    return ac_power_factor &&
      ac_power_factor.max <= 1 &&
      dynamics === 'published rms power-factor test'
      ? {
          prospective_a,
          voltage_v,
          ac_power_factor,
          ac_fault_dynamics: 'published_rms_pf_test_conditions' as const,
        }
      : undefined;
  };
  const interruption = fault('interruption');
  // Clearing and no-operation tests have separate current regions. Neither
  // is valid outside its own voltage, dynamics and timing scope.
  const has = (scope: string) => [...members.keys()].some((item) => item.startsWith(scope + ' '));
  const readClearing = (scope: string) => {
    const bounds = fault(scope);
    const maximum_s = quantity(scope + ' maximum time', 's');
    const maximum_a2s = quantity(scope + ' maximum integral', 'a²s');
    return bounds && maximum_s && maximum_a2s ? { ...bounds, maximum_s, maximum_a2s } : undefined;
  };
  const hasClearing = has('total clearing');
  const clearing = hasClearing ? readClearing('total clearing') : undefined;
  const hasOverload = has('overload clearing');
  const overload = hasOverload ? readClearing('overload clearing') : undefined;
  const hasPreArcing = has('pre-arcing');
  const preArcing = hasPreArcing ? readClearing('pre-arcing') : undefined;
  const hasLetThrough = has('peak let-through');
  const letThroughBounds = hasLetThrough ? fault('peak let-through') : undefined;
  const letThrough = quantity('peak let-through maximum current', 'a');

  const hasFaultCurve = has('time-current curve');
  const curveConditions = hasFaultCurve ? fault('time-current curve') : undefined;
  const thermal = text('time-current curve thermal state')?.toLowerCase();
  const curve = hasFaultCurve ? readTimeCurrentSections(members, 'time-current curve') : undefined;
  const thermal_state =
    thermal === 'throughout application'
      ? 'throughout_application'
      : thermal === 'cold start only'
        ? 'cold_start_only'
        : undefined;
  const curveQualified: InterruptingApplication['time_current'] =
    curveConditions &&
    curve &&
    thermal_state &&
    Object.values(curve.sections).every((series) =>
      series.every(({ points }) =>
        points.every(
          ({ current_a }) =>
            current_a >= curveConditions.prospective_a.min &&
            current_a <= curveConditions.prospective_a.max,
        ),
      ),
    ) &&
    !checkTimeCurrentConsistency(curveConditions.prospective_a, curve.sections)
      ? {
          version: 'protective-device-time-current.v2' as const,
          source_ref_ids: [sourceRef],
          locator: curve.locator,
          thermal_state,
          conditions: curveConditions,
          ...curve.sections,
        }
      : undefined;

  const hasRideThrough = has('ride-through');
  const rideCurrent = range('ride-through tested current', 'a');
  const rideTime = quantity('ride-through minimum non-operation time', 's');
  const hasRecovery = members.has('ride-through minimum repeat interval');
  const recovery = quantity('ride-through minimum repeat interval', 's');
  const hasServiceCurve = has('ride-through service curve');
  const serviceCurve = hasServiceCurve
    ? readTimeCurrentSections(members, 'ride-through service curve')
    : undefined;
  const serviceSection = serviceCurve?.sections.earliest_operation;
  const serviceApplicable =
    rideCurrent &&
    serviceSection?.every(({ points }) =>
      points.every(({ current_a }) => current_a >= rideCurrent.min && current_a <= rideCurrent.max),
    );
  if (
    (!ambient && (!allowUnstatedAmbient || hasAmbient)) ||
    !working ||
    !continuous ||
    (hasNominal && (!nominal || nominal < continuous)) ||
    !standard ||
    !interruption ||
    (use !== 'primary' && use !== 'supplemental') ||
    (direction !== 'line to load' && direction !== 'bidirectional') ||
    (polarity !== undefined &&
      (domain !== 'dc' || (polarity !== 'positive' && polarity !== 'negative'))) ||
    !line ||
    !identifier.test(line) ||
    !Number.isSafeInteger(poles) ||
    poles < 1 ||
    (domain === 'ac' && (!phases || ![1, 2, 3].includes(phases) || !frequency)) ||
    (hasClearing && !clearing) ||
    (hasOverload && !overload) ||
    (hasPreArcing && !preArcing) ||
    (hasLetThrough && (!letThroughBounds || !letThrough)) ||
    (hasFaultCurve && !curveQualified) ||
    (hasRideThrough && (!rideCurrent || !rideTime)) ||
    (hasRecovery && !recovery) ||
    (hasServiceCurve && !serviceApplicable) ||
    members.size
  )
    return undefined;
  return {
    source_ref_ids: [sourceRef],
    domain,
    ...(ambient
      ? { ambient_c: ambient }
      : { rating_environment_basis: protectionEnvironmentBasis }),
    working_voltage_v: working,
    continuous_a: continuous,
    ...(nominal ? { nominal_a: nominal } : {}),
    standard,
    use,
    ...(frequency && phases ? { frequency_hz: frequency, phases } : {}),
    breaker: {
      poles_in_series: poles,
      direction: direction === 'line to load' ? 'line_to_load' : 'bidirectional',
      ...(polarity ? { polarity } : {}),
      line_port_id: line,
    },
    interruption,
    ...(clearing ? { total_clearing: clearing } : {}),
    ...(overload ? { overload_clearing: overload } : {}),
    ...(preArcing ? { pre_arcing: preArcing } : {}),
    ...(letThroughBounds && letThrough
      ? { peak_let_through: { ...letThroughBounds, maximum_peak_a: letThrough } }
      : {}),
    ...(curveQualified ? { time_current: curveQualified } : {}),
    ...(rideCurrent && rideTime
      ? {
          ride_through: {
            tested_current_a: rideCurrent,
            minimum_s: rideTime,
            ...(recovery ? { minimum_repeat_interval_s: recovery } : {}),
            ...(serviceApplicable && serviceCurve && serviceSection
              ? {
                  service_curve: {
                    version: 'protective-device-service-curve.v1',
                    source_ref_ids: [sourceRef],
                    locator: serviceCurve.locator,
                    earliest_operation: serviceSection,
                  },
                }
              : {}),
          },
        }
      : {}),
  };
}
