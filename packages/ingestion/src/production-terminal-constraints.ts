import type { JsonValue } from './contracts.js';
import type { QualifiedFactArtifact } from './production-contracts.js';
import { deterministicSerialize } from './production-contracts.js';
import { parseExactUnitValue, resolveUnit } from './units.js';

const terminal =
  /^(?:terminal|connection point) ([a-z0-9][a-z0-9._-]*)\s*(?:[:–-]\s*|\s+)(conductor (?:area|size|cross[- ]section|materials?)|insulation types?|dc mating interface|accepted (?:mates|mate interfaces)|dc polarity|working (?:dc|ac) voltage|continuous dc current|timed dc service|(?:dc|ac) fault energy withstand|terminal mating family|terminal rating temperature|maximum conductor temperature|operating ambient temperature)$/i;
const scopedContinuous =
  /^(?:terminal|connection point) ([a-z0-9][a-z0-9._-]*)\s*[:–-]\s*continuous (dc|ac) current at ambient$/i;
const matingDuty =
  /^(?:terminal|connection point) ([a-z0-9][a-z0-9._-]*)\s*[:–-]\s*dc mating (working voltage|continuous current(?: at ambient)?|fault energy withstand|maximum conductor temperature)$/i;

export const TERMINAL_ATTRIBUTE_SCOPE_REVISION = 'terminal-attribute-scope.v1';
export const hasScopedTerminalConstraintLabel = (fact: QualifiedFactArtifact) =>
  scopedContinuous.test(fact.metadata.source_label?.trim() ?? '') ||
  matingDuty.test(fact.metadata.source_label?.trim() ?? '');
export const scopedTerminalPointId = (fact: QualifiedFactArtifact) => {
  const parsed = scopedContinuous.exec(fact.metadata.source_label?.trim() ?? '');
  return parsed?.[2].toLowerCase() === 'ac' && readConstraint(fact, true, true)
    ? parsed[1].toLowerCase()
    : undefined;
};

export const hasTerminalConstraintLabel = (fact: QualifiedFactArtifact) =>
  terminal.test(fact.metadata.source_label?.trim() ?? '');
export const hasTimedDcServiceLabel = (fact: QualifiedFactArtifact) =>
  terminal.exec(fact.metadata.source_label?.trim() ?? '')?.[2].toLowerCase() === 'timed dc service';

const cableLabel =
  /^(?:(?:factory |preterminated )?(?:dc )?cable (?:ends|end points|length|conductor (?:area|material)|insulation(?: type)?|field end))$/i;
export const hasCableConstraintLabel = (fact: QualifiedFactArtifact) =>
  cableLabel.test(fact.metadata.source_label?.trim() ?? '');

type Member = {
  point: string;
  kind: 'termination_rating' | 'dc_mating';
  property: string;
  value: JsonValue;
  domain?: 'dc' | 'ac';
  ambient_c?: { min: number; max: number };
};

function tokenList(raw: string, pattern = /^[a-z0-9][a-z0-9._-]*$/) {
  if (/^(?:n\s*\/\s*a|not applicable|unknown|not stated)$/i.test(raw)) return undefined;
  const values = raw.split(/\s*[,;/]\s*/).map((part) => part.trim().toLowerCase());
  return values.every((value) => pattern.test(value)) && new Set(values).size === values.length
    ? values.sort()
    : undefined;
}

/** Preserve the exact factory assembly. Installation cable sizing may compare
 * its length and section but cannot substitute a different conductor or end. */
export function composeCableConstraints(
  facts: readonly QualifiedFactArtifact[],
  sourceRef: string,
  owned: (fact: QualifiedFactArtifact) => boolean,
): JsonValue | undefined {
  if (!facts.every(owned)) return undefined;
  const fields = new Map<string, JsonValue>();
  for (const fact of facts) {
    const label = fact.metadata.source_label!.trim().toLowerCase();
    const raw = String(fact.metadata.raw_value).trim();
    const unit = fact.metadata.source_unit;
    let name: string;
    let value: JsonValue | undefined;
    if (/ (?:ends|end points)$/.test(label)) {
      name = 'end_point_ids';
      const ends = !unit && tokenList(raw);
      if (ends && ends.length === 2) value = ends;
    } else if (label.endsWith('length')) {
      name = 'length_m';
      const length = parseExactUnitValue(raw, unit);
      if (length?.unit.dimension === 'length' && length.value > 0)
        value = resolveUnit('m')!.fromCanonical(length.unit.toCanonical(length.value));
    } else if (label.endsWith('conductor area')) {
      name = 'area_mm2';
      const area = /^(\d+(?:\.\d+)?)\s*(mm[²2])?$/i.exec(raw);
      if (area && (area[2] || unit) && (!unit || /^mm[²2]$/i.test(unit)) && Number(area[1]) > 0)
        value = Number(area[1]);
    } else if (label.endsWith('field end')) {
      name = 'field_end';
      const end = /^([a-z0-9][a-z0-9._-]*)\s*[,;]\s*(positive|negative)$/i.exec(raw);
      if (end && !unit) value = { point_id: end[1].toLowerCase(), conductor: end[2].toLowerCase() };
    } else {
      name = label.endsWith('material') ? 'material' : 'insulation_type';
      const item = !unit && tokenList(raw);
      if (item && item.length === 1) value = item[0];
    }
    if (
      value === undefined ||
      (typeof value === 'number' && !Number.isFinite(value)) ||
      (fields.has(name) &&
        deterministicSerialize(fields.get(name)) !== deterministicSerialize(value))
    )
      return undefined;
    fields.set(name, value);
  }
  if (
    !['end_point_ids', 'length_m', 'area_mm2', 'material', 'insulation_type'].every((name) =>
      fields.has(name),
    )
  )
    return undefined;
  return { source_ref_id: sourceRef, ...Object.fromEntries(fields) };
}

// Scope is per physical point. A connector's family/shape is not a mate
// identity, and a size interval is not permission to insert multiple wires.
function readConstraint(
  fact: QualifiedFactArtifact,
  owned: boolean,
  allowScoped = false,
): Member | undefined {
  if (owned && allowScoped) {
    const sourceLabel = fact.metadata.source_label?.trim() ?? '';
    const scoped = scopedContinuous.exec(sourceLabel);
    const mating = matingDuty.exec(sourceLabel);
    const matingMember = mating?.[2].toLowerCase();
    if (mating && matingMember !== 'continuous current at ambient') {
      const units = {
        'working voltage': ['working_voltage_v', 'VDC'],
        'continuous current': ['continuous_a', 'A'],
        'fault energy withstand': ['withstand_a2s', 'A²s'],
        'maximum conductor temperature': ['maximum_conductor_temperature_c', '°C'],
      } as const;
      const [property, unit] = units[matingMember as keyof typeof units];
      const quantity = /^([+-]?\d+(?:\.\d+)?)\s*(\S+)$/i.exec(
        String(fact.metadata.raw_value).trim(),
      );
      const value = Number(quantity?.[1]);
      if (
        !quantity ||
        fact.metadata.source_unit ||
        quantity[2].toLowerCase() !== unit.toLowerCase() ||
        !Number.isFinite(value) ||
        (unit !== '°C' && value <= 0)
      )
        return;
      return { point: mating[1].toLowerCase(), kind: 'dc_mating', property, value, domain: 'dc' };
    }
    const owner = scoped ?? mating;
    if (owner) {
      // This statement qualifies current for the named terminal only. It does
      // not set a permissible ambient range for the complete terminal row.
      const raw = String(fact.metadata.raw_value).trim();
      const match =
        /^(\d+(?:\.\d+)?)\s*(A RMS|A)\s+at\s+([+-]?\d+(?:\.\d+)?)\s*(?:to|–)\s*([+-]?\d+(?:\.\d+)?)\s*°C$/i.exec(
          raw,
        );
      const domain = scoped?.[2].toLowerCase() === 'ac' ? 'ac' : 'dc';
      if (
        !match ||
        fact.metadata.source_unit ||
        (domain === 'ac') !== (match[2].toLowerCase() === 'a rms')
      )
        return;
      const [value, min, max] = [match[1], match[3], match[4]].map(Number);
      if (![value, min, max].every(Number.isFinite) || value <= 0 || min > max) return;
      return {
        point: owner[1].toLowerCase(),
        kind: mating ? 'dc_mating' : 'termination_rating',
        property: 'continuous_a',
        value,
        domain,
        ambient_c: { min, max },
      };
    }
  }
  const match = terminal.exec(fact.metadata.source_label?.trim() ?? '');
  if (!match || !owned) return undefined;
  const point = match[1].toLowerCase();
  const label = match[2].toLowerCase();
  const raw = String(fact.metadata.raw_value).trim();
  const sourceUnit = fact.metadata.source_unit;
  if (label === 'timed dc service') {
    // Normal loss-of-leg service needs a published time/current pair. A
    // terminal fault energy limit cannot authorize that service use.
    const published =
      /^(\d+(?:\.\d+)?)\s*A for (\d+(?:\.\d+)?)\s*s(?:; minimum repeat interval (\d+(?:\.\d+)?)\s*s)?$/i.exec(
        raw,
      );
    if (!published || sourceUnit) return undefined;
    const [maximum_a, maximum_s, minimum_repeat_interval_s] = published.slice(1).map(Number);
    if (
      ![maximum_a, maximum_s, ...(published[3] ? [minimum_repeat_interval_s] : [])].every(
        (value) => Number.isFinite(value) && value > 0,
      )
    )
      return undefined;
    return {
      point,
      kind: 'termination_rating',
      property: 'service_transient',
      domain: 'dc',
      value: { maximum_a, maximum_s, ...(published[3] ? { minimum_repeat_interval_s } : {}) },
    };
  }
  const electrical = {
    'working dc voltage': ['working_voltage_v', 'VDC', 'dc'],
    'continuous dc current': ['continuous_a', 'A', 'dc'],
    'dc fault energy withstand': ['withstand_a2s', 'A²s', 'dc'],
    'working ac voltage': ['working_voltage_v', 'VAC', 'ac'],
    'ac fault energy withstand': ['withstand_a2s', 'A²s', 'ac'],
  } as const;
  if (Object.hasOwn(electrical, label)) {
    const [property, unit, domain] = electrical[label as keyof typeof electrical];
    const quantity = /^(\d+(?:\.\d+)?)\s*(\S+)$/i.exec(raw);
    const value = Number(quantity?.[1]);
    if (
      !quantity ||
      !Number.isFinite(value) ||
      value <= 0 ||
      quantity[2].toLowerCase() !== unit.toLowerCase() ||
      (sourceUnit && sourceUnit.toLowerCase() !== unit.toLowerCase())
    )
      return undefined;
    return { point, kind: 'termination_rating', property, value, domain };
  }
  if (/^conductor (?:area|size|cross[- ]section)$/.test(label)) {
    // Area is required explicitly. AWG is a gauge designation and this parser
    // establishes no equivalence or permissible terminal geometry from it.
    const values = /^(\d+(?:\.\d+)?)\s*(mm[²2])?\s*(?:to|–|-)\s*(\d+(?:\.\d+)?)\s*(mm[²2])?$/i.exec(
      raw,
    );
    if (
      !values ||
      !(values[2] || values[4] || sourceUnit) ||
      (sourceUnit && !/^mm[²2]$/i.test(sourceUnit))
    )
      return undefined;
    const min = Number(values[1]);
    const max = Number(values[3]);
    return Number.isFinite(min) && Number.isFinite(max) && min > 0 && min <= max
      ? { point, kind: 'termination_rating', property: 'area_mm2', value: { min, max } }
      : undefined;
  }
  if (/^conductor materials?$|^insulation types?$/.test(label)) {
    const materials = label.startsWith('conductor');
    // Jacket and terminal families can be published names with spaces. Only
    // explicit names are carried through for comparison with the fitted leg.
    const values = tokenList(
      raw.replace(/\s+or\s+/gi, ','),
      materials ? undefined : /^[a-z0-9][a-z0-9. _-]*$/,
    );
    return values && !sourceUnit
      ? {
          point,
          kind: 'termination_rating',
          property: materials ? 'materials' : 'insulation_types',
          value: values,
        }
      : undefined;
  }
  if (label.endsWith('temperature')) {
    // Celsius is the consumer's terminal and conductor temperature basis.
    // Preserve a separate ambient applicability range without interpolation.
    if (sourceUnit && !/^°C$/i.test(sourceUnit)) return undefined;
    if (label === 'operating ambient temperature') {
      const interval =
        /^([+-]?\d+(?:\.\d+)?)\s*(°C)?\s*(?:to|–|-)\s*([+-]?\d+(?:\.\d+)?)\s*(°C)?$/i.exec(raw);
      if (!interval || !(interval[2] || interval[4] || sourceUnit)) return undefined;
      const min = Number(interval[1]);
      const max = Number(interval[3]);
      return Number.isFinite(min) && Number.isFinite(max) && min <= max
        ? { point, kind: 'termination_rating', property: 'ambient_c', value: { min, max } }
        : undefined;
    }
    const quantity = /^([+-]?\d+(?:\.\d+)?)\s*(°C)?$/i.exec(raw);
    if (!quantity || !(quantity[2] || sourceUnit)) return undefined;
    const value = Number(quantity[1]);
    return Number.isFinite(value)
      ? {
          point,
          kind: 'termination_rating',
          property:
            label === 'terminal rating temperature'
              ? 'rating_temperature_c'
              : 'maximum_temperature_c',
          value,
        }
      : undefined;
  }
  if (sourceUnit) return undefined;
  if (label === 'terminal mating family') {
    const family = tokenList(raw, /^[a-z0-9][a-z0-9. _-]*$/);
    return family?.length === 1
      ? { point, kind: 'termination_rating', property: 'mating_family', value: family[0] }
      : undefined;
  }
  if (label === 'dc polarity')
    return /^(?:positive|negative)$/i.test(raw)
      ? { point, kind: 'dc_mating', property: 'conductor', value: raw.toLowerCase() }
      : undefined;
  if (label === 'dc mating interface')
    return /^[a-z0-9][a-z0-9._-]*$/i.test(raw)
      ? { point, kind: 'dc_mating', property: 'interface_id', value: raw.toLowerCase() }
      : undefined;
  const mates = /^none$/i.test(raw) ? [] : tokenList(raw);
  return mates
    ? { point, kind: 'dc_mating', property: 'accepted_mate_interface_ids', value: mates }
    : undefined;
}

type Point = { id: string; port_id?: string; connection_kind: string };

/** Hold a conflicting member independently of valid neighboring terminal
 * values. Exact mates cannot be projected until their point, connector identity,
 * polarity, and DC port are owned by the same retained publication.
 */
const compatible = (a: Member, b: Member) =>
  deterministicSerialize(a.value) === deterministicSerialize(b.value) &&
  deterministicSerialize(a.ambient_c ?? null) === deterministicSerialize(b.ambient_c ?? null);

export function qualifyTerminalConstraints(
  facts: readonly QualifiedFactArtifact[],
  points: readonly Point[],
  owned: (fact: QualifiedFactArtifact) => boolean,
  ownsPort: (point: Point, fact: QualifiedFactArtifact, domain: 'dc' | 'ac') => boolean,
  allowScoped = false,
) {
  const accepted: { fact: QualifiedFactArtifact; member: Member }[] = [];
  const held: QualifiedFactArtifact[] = [];
  for (const fact of facts) {
    const member = readConstraint(fact, owned(fact), allowScoped);
    const point = points.find((point) => point.id === member?.point);
    if (
      !member ||
      !point ||
      (member.domain !== undefined && !ownsPort(point, fact, member.domain)) ||
      (member.kind === 'dc_mating' &&
        (point.connection_kind !== 'mating_connector' || !ownsPort(point, fact, 'dc')))
    ) {
      held.push(fact);
    } else {
      accepted.push({ fact, member });
    }
  }
  const distinct = accepted.filter((entry) => {
    const conflicting = accepted.some(
      ({ member }) =>
        member.point === entry.member.point &&
        member.kind === entry.member.kind &&
        member.property === entry.member.property &&
        !compatible(member, entry.member),
    );
    if (conflicting) held.push(entry.fact);
    return !conflicting;
  });
  const projected = distinct.filter(({ fact, member }) => {
    if (member.kind !== 'dc_mating') return true;
    const complete = ['interface_id', 'conductor'].every((property) =>
      distinct.some(
        (candidate) =>
          candidate.member.point === member.point &&
          candidate.member.kind === 'dc_mating' &&
          candidate.member.property === property,
      ),
    );
    if (!complete) held.push(fact);
    return complete;
  });
  return { projected: projected.map(({ fact }) => fact), held };
}

export function composeTerminalConstraints(
  point: Point,
  sourceRef: string,
  facts: readonly QualifiedFactArtifact[],
  owned: (fact: QualifiedFactArtifact) => boolean,
  allowScoped = false,
) {
  const values = facts.map((fact) => readConstraint(fact, owned(fact), allowScoped));
  if (values.some((value) => !value)) return undefined;
  const members = values.filter((value): value is Member => value?.point === point.id);
  if (
    members.some((a) =>
      members.some((b) => a.kind === b.kind && a.property === b.property && !compatible(a, b)),
    )
  )
    return undefined;
  const fields = (kind: Member['kind']) =>
    Object.fromEntries(
      members
        .filter((value) => value.kind === kind)
        .map(({ property, value }) => [property, value]),
    );
  const mating = fields('dc_mating');
  const domains = new Set(members.flatMap(({ domain }) => (domain ? [domain] : [])));
  if (domains.size > 1) return undefined;
  const [domain] = domains;
  const attributeConditions = (kind: Member['kind']): Record<string, JsonValue> => {
    const conditions = Object.fromEntries(
      members.flatMap((member) =>
        member.kind === kind && member.ambient_c
          ? [[member.property, { ambient_c: member.ambient_c }]]
          : [],
      ),
    );
    return Object.keys(conditions).length ? { attribute_conditions: conditions } : {};
  };
  if (
    Object.keys(mating).length &&
    (point.connection_kind !== 'mating_connector' || !mating.interface_id || !mating.conductor)
  )
    return undefined;
  return {
    rating: {
      ...fields('termination_rating'),
      ...attributeConditions('termination_rating'),
      ...(domain ? { domain } : {}),
    },
    ...(Object.keys(mating).length
      ? { mating: { ...mating, ...attributeConditions('dc_mating'), source_ref_id: sourceRef } }
      : {}),
  };
}
