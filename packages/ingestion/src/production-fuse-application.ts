import {
  checkTimeCurrentConsistency,
  protectionEnvironmentBasis,
  validTimeCurrentSections,
  type PublishedTimeCurrent,
  type TimeCurrentPoint,
  type TimeCurrentSection,
} from '@expedition/engineering-core';
import type { JsonValue } from './contracts.js';
import { deterministicSerialize, type QualifiedFactArtifact } from './production-contracts.js';

const topology =
  /^dc fuse ([a-z0-9][a-z0-9._-]*)\s*[:–-]\s*(?:protected contacts|protected relationship)$/i;
const base =
  /^dc fuse\s*[:–-]\s*(form factor|standard|application use|operating ambient|working voltage|continuous current|interrupting prospective current|interrupting voltage|interrupting dc time constant)$/i;
const curve =
  /^(?:dc fuse (?:time[- ]current )?curve\s*[:–-]\s*(?:prospective current|applied voltage|dc time constant|thermal state|interpolation)|(?:earliest operation|latest total clearing) at \d+(?:\.\d+)?\s*A)$/i;

const labelOf = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';
const rawOf = (fact: QualifiedFactArtifact) => String(fact.metadata.raw_value).trim();
export const hasFuseTopologyLabel = (fact: QualifiedFactArtifact) => topology.test(labelOf(fact));
export const hasFuseApplicationLabel = (fact: QualifiedFactArtifact) => base.test(labelOf(fact));
export const hasFuseCurveLabel = (fact: QualifiedFactArtifact) => curve.test(labelOf(fact));

function put<T>(members: Map<string, T>, name: string, value: T) {
  if (
    members.has(name) &&
    deterministicSerialize(members.get(name)) !== deterministicSerialize(value)
  )
    return false;
  members.set(name, value);
  return true;
}

export function protectiveQuantity(fact: QualifiedFactArtifact, unit: string) {
  const match = /^(\d+(?:\.\d+)?)\s*(\S+)$/i.exec(rawOf(fact));
  const value = Number(match?.[1]);
  return Number.isFinite(value) &&
    value > 0 &&
    match?.[2].toLowerCase() === unit &&
    (!fact.metadata.source_unit || fact.metadata.source_unit.toLowerCase() === unit)
    ? value
    : undefined;
}

export function protectiveRange(fact: QualifiedFactArtifact, unit: string, floor: number) {
  const match = /^(-?\d+(?:\.\d+)?)\s*(?:to|–)\s*(-?\d+(?:\.\d+)?)\s*(\S+)$/i.exec(rawOf(fact));
  const min = Number(match?.[1]);
  const max = Number(match?.[2]);
  return min >= floor &&
    min <= max &&
    Number.isFinite(min) &&
    Number.isFinite(max) &&
    match?.[3].toLowerCase() === unit &&
    (!fact.metadata.source_unit || fact.metadata.source_unit.toLowerCase() === unit)
    ? { min, max }
    : undefined;
}

const amount = protectiveQuantity;
const window = protectiveRange;

export function projectFuseTopology(
  facts: readonly QualifiedFactArtifact[],
  owned: (fact: QualifiedFactArtifact) => boolean,
) {
  const instances = new Map<
    string,
    {
      id: string;
      function: 'overcurrent';
      application: 'external_circuit';
      target: { kind: 'conductive_relationship'; id: string };
    }
  >();
  for (const fact of facts) {
    const id = topology.exec(labelOf(fact))?.[1]?.toLowerCase();
    const contact = rawOf(fact).toLowerCase();
    if (
      !id ||
      !owned(fact) ||
      fact.metadata.source_unit ||
      !/^[a-z0-9][a-z0-9._-]*$/.test(contact) ||
      !put(instances, id, {
        id,
        function: 'overcurrent',
        application: 'external_circuit',
        target: { kind: 'conductive_relationship', id: contact },
      })
    )
      return undefined;
  }
  return { instances: [...instances.values()].sort((a, b) => a.id.localeCompare(b.id)) };
}

type Window = { min: number; max: number };

export const curveModes = new Map<string, TimeCurrentSection['interpolation']>([
  ['linear', 'linear'],
  ['log current', 'log_current'],
  ['log time', 'log_time'],
  ['log-log', 'log_log'],
  ['published points only', 'knots_only'],
]);

function projectFuseCurve(
  facts: readonly QualifiedFactArtifact[],
  source: string,
  owned: (fact: QualifiedFactArtifact) => boolean,
): PublishedTimeCurrent | undefined {
  const context = new Map<string, JsonValue>();
  const bounds = {
    earliest_operation: new Map<string, TimeCurrentPoint>(),
    latest_total_clearing: new Map<string, TimeCurrentPoint>(),
  };
  const locators = new Map<string, object>();
  for (const fact of facts) {
    if (!owned(fact)) return undefined;
    const label = labelOf(fact).toLowerCase();
    const point = /^(earliest operation|latest total clearing) at (\d+(?:\.\d+)?)\s*A$/i.exec(
      label,
    );
    const location = fact.evidence?.find((item) => item.role === 'value' && item.locator)?.locator;
    if (!location) return undefined;
    locators.set(deterministicSerialize(location), location);
    if (point) {
      const current_a = Number(point[2]);
      const time_s = amount(fact, 's');
      const series =
        point[1] === 'earliest operation'
          ? bounds.earliest_operation
          : bounds.latest_total_clearing;
      if (
        !time_s ||
        !Number.isFinite(current_a) ||
        current_a <= 0 ||
        !put(series, String(current_a), { current_a, time_s })
      )
        return undefined;
      continue;
    }
    let key: string;
    let value: JsonValue | undefined;
    if (label.endsWith('prospective current')) {
      key = 'prospective_a';
      value = window(fact, 'a', Number.MIN_VALUE);
    } else if (label.endsWith('applied voltage')) {
      key = 'voltage_v';
      value = window(fact, 'vdc', Number.MIN_VALUE);
    } else if (label.endsWith('dc time constant')) {
      key = 'dc_time_constant_ms';
      value = window(fact, 'ms', 0);
    } else if (label.endsWith('thermal state')) {
      key = 'thermal_state';
      const state = rawOf(fact).toLowerCase();
      if (
        !fact.metadata.source_unit &&
        (state === 'throughout application' || state === 'cold start only')
      )
        value = state.replaceAll(' ', '_');
    } else {
      key = 'interpolation';
      if (!fact.metadata.source_unit) value = curveModes.get(rawOf(fact).toLowerCase());
    }
    if (value === undefined || !put(context, key, value)) return undefined;
  }
  const prospective_a = context.get('prospective_a') as Window | undefined;
  const voltage_v = context.get('voltage_v') as Window | undefined;
  const dc_time_constant_ms = context.get('dc_time_constant_ms') as Window | undefined;
  const thermal_state = context.get('thermal_state') as
    PublishedTimeCurrent['thermal_state'] | undefined;
  const interpolation = context.get('interpolation') as
    TimeCurrentSection['interpolation'] | undefined;
  // Graph axes do not authorize interpolation. An explicit point-only
  // publication remains usable at those exact currents.
  if (!prospective_a || !voltage_v || !dc_time_constant_ms || !thermal_state || !interpolation)
    return undefined;
  const sections: Partial<Record<keyof typeof bounds, TimeCurrentSection[]>> = {};
  for (const name of ['earliest_operation', 'latest_total_clearing'] as const) {
    const values = bounds[name];
    if (!values.size) continue;
    const points = [...values.values()].sort((a, b) => a.current_a - b.current_a);
    sections[name] = [{ points, interpolation }];
  }
  if (
    !Object.keys(sections).length ||
    Object.values(sections).some(
      (series) =>
        !validTimeCurrentSections(series) ||
        series[0].points.some(
          ({ current_a }) => current_a < prospective_a.min || current_a > prospective_a.max,
        ),
    ) ||
    checkTimeCurrentConsistency(prospective_a, sections)
  )
    return undefined;
  const conditions = { prospective_a, voltage_v, dc_time_constant_ms };
  return {
    version: 'protective-device-time-current.v2',
    source_ref_ids: [source],
    locator: deterministicSerialize(
      [...locators].sort(([a], [b]) => a.localeCompare(b)).map(([, location]) => location),
    ),
    thermal_state,
    conditions,
    ...sections,
  };
}

export const PROTECTION_ENVIRONMENT_COMPOSITION_REVISION = 'production-protection-environment.v1';

export function projectFuseApplication(
  facts: readonly QualifiedFactArtifact[],
  source: string,
  owned: (fact: QualifiedFactArtifact) => boolean,
  allowUnstatedAmbient = false,
): JsonValue | undefined {
  const topology = projectFuseTopology(facts.filter(hasFuseTopologyLabel), owned);
  if (topology?.instances.length !== 1) return undefined;
  const members = new Map<string, JsonValue>();
  for (const fact of facts.filter(hasFuseApplicationLabel)) {
    if (!owned(fact)) return undefined;
    const label = base.exec(labelOf(fact))![1].toLowerCase();
    const raw = rawOf(fact);
    const unitless =
      !fact.metadata.source_unit &&
      !/^(?:n\s*\/\s*a|unknown|not specified)$/i.test(raw) &&
      raw.length > 0;
    const meaning = {
      'form factor': () => (unitless ? raw : undefined),
      standard: () => (unitless ? raw : undefined),
      'application use': () =>
        unitless && /^(primary|supplemental)$/i.test(raw) ? raw.toLowerCase() : undefined,
      'operating ambient': () => window(fact, '°c', -Infinity),
      'working voltage': () => amount(fact, 'vdc'),
      'continuous current': () => amount(fact, 'a'),
      'interrupting prospective current': () => window(fact, 'a', Number.MIN_VALUE),
      'interrupting voltage': () => window(fact, 'vdc', Number.MIN_VALUE),
      'interrupting dc time constant': () => window(fact, 'ms', 0),
    } as const;
    const value = meaning[label as keyof typeof meaning]();
    if (value === undefined || !put(members, label, value)) return undefined;
  }
  const {
    'form factor': form_factor,
    standard,
    'application use': use,
    'operating ambient': ambient_c,
    'working voltage': working_voltage_v,
    'continuous current': continuous_a,
    'interrupting prospective current': prospective_a,
    'interrupting voltage': voltage_v,
    'interrupting dc time constant': dc_time_constant_ms,
  } = Object.fromEntries(members);
  if (
    !form_factor ||
    !standard ||
    !use ||
    (!ambient_c && !allowUnstatedAmbient) ||
    !working_voltage_v ||
    !continuous_a ||
    !prospective_a ||
    !voltage_v ||
    !dc_time_constant_ms
  )
    return undefined;
  const curveFacts = facts.filter(hasFuseCurveLabel);
  const time_current = curveFacts.length ? projectFuseCurve(curveFacts, source, owned) : undefined;
  if (curveFacts.length && !time_current) return undefined;
  return {
    kind: 'fuse',
    protection_id: topology.instances[0].id,
    form_factor,
    applications: [
      {
        source_ref_ids: [source],
        domain: 'dc',
        ...(ambient_c ? { ambient_c } : { rating_environment_basis: protectionEnvironmentBasis }),
        working_voltage_v,
        continuous_a,
        standard,
        use,
        interruption: { prospective_a, voltage_v, dc_time_constant_ms },
        ...(time_current ? { time_current } : {}),
      },
    ],
  } as unknown as JsonValue;
}
