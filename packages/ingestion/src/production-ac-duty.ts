import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import type { JsonValue } from './contracts.js';
import type { QualifiedFactArtifact } from './production-contracts.js';
import { composeSplitDuty, splitDutyGroup } from './production-ac-split-duty.js';

type Equipment = NonNullable<ComponentLibraryRecord['ac_equipment']>;
type ContactRange = NonNullable<Equipment['contact_operating_ranges']>[string];
type Service = NonNullable<NonNullable<Equipment['inversion']>['timed']>;
type Input = NonNullable<NonNullable<Equipment['inversion']>['timed_dc']>;
export const AC_CONTACT_SCOPE_REVISION = 'production-ac-contact-scope.v1';

const number = '(\\d+(?:\\.\\d+)?)';
const kind =
  /^(?:ac (inverter|pass-through): (timed output|timed battery input|regulated output voltage|regulated output frequency)|ac contact ([a-z0-9][a-z0-9._-]*): (operating limits|timed service))$/i;
const sourceLabel = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';
function range(raw: string, unit: string) {
  const parsed = new RegExp(`^${number}\\s*(?:to|–)\\s*${number}\\s*${unit}$`, 'i').exec(raw);
  const min = Number(parsed?.[1]);
  const max = Number(parsed?.[2]);
  return Number.isFinite(min) && Number.isFinite(max) && min > 0 && min <= max
    ? { min, max }
    : undefined;
}

export function acDutyGroup(fact: QualifiedFactArtifact) {
  const split = splitDutyGroup(fact);
  if (split) return split;
  const group = kind.exec(sourceLabel(fact));
  return group && `duty.${group[1] ?? group[3]}.${group[2] ?? group[4]}`.toLowerCase();
}

/** Operating bounds and normal service transients have independent published
 * witnesses. Leaving either absent gives no fault or interrupting authority.
 */
export function composeAcDuty(
  facts: readonly QualifiedFactArtifact[],
  operating: Record<string, JsonValue>,
  owned: (fact: QualifiedFactArtifact) => boolean,
  scopedContacts = false,
): { contact_operating_ranges?: Record<string, ContactRange> } | undefined {
  const contacts: Record<string, ContactRange> = {};
  const contactTimed = new Map<
    string,
    {
      service: NonNullable<ContactRange['service_transient']>;
      ambient?: ContactRange['voltage_v'];
    }
  >();
  const seen = new Set<string>();
  for (const fact of facts.filter((item) => !splitDutyGroup(item))) {
    const label = kind.exec(sourceLabel(fact));
    const group = acDutyGroup(fact);
    if (!label || !group || seen.has(group) || !owned(fact) || fact.metadata.source_unit)
      return undefined;
    seen.add(group);
    let raw = String(fact.metadata.raw_value).trim();
    const contact = label[3]?.toLowerCase();
    if (contact) {
      // A suffix belongs to the exact assertion on this source row. It is
      // independent of the conditions of a separate sustained or timed fact.
      const appended =
        scopedContacts &&
        /;\s*ambient\s+(-?\d+(?:\.\d+)?)\s+to\s+(-?\d+(?:\.\d+)?)\s*°C$/i.exec(raw);
      const ambient = appended ? { min: Number(appended[1]), max: Number(appended[2]) } : undefined;
      if (appended && ambient) {
        if (
          !Number.isFinite(ambient.min) ||
          !Number.isFinite(ambient.max) ||
          ambient.min > ambient.max
        )
          return undefined;
        raw = raw.slice(0, appended.index);
      }
      if (label[4].toLowerCase() === 'timed service') {
        const profile = new RegExp(
          `^${number}\\s*A RMS for ${number}\\s*s; minimum repeat interval ${number}\\s*s$`,
          'i',
        ).exec(raw);
        if (!profile) return undefined;
        const [maximum_a, maximum_s, minimum_repeat_interval_s] = profile.slice(1).map(Number);
        if (![maximum_a, maximum_s, minimum_repeat_interval_s].every(positive)) return undefined;
        contactTimed.set(contact, {
          service: { maximum_a, maximum_s, minimum_repeat_interval_s },
          ambient,
        });
      } else {
        const members = /^([^;]+);\s*([^;]+);\s*(.+)$/i.exec(raw);
        const voltage_v = members && range(members[1].trim(), 'VAC');
        const frequency_hz = members && range(members[2].trim(), 'Hz');
        const continuous =
          members && new RegExp(`^${number}\\s*A RMS$`, 'i').exec(members[3].trim());
        const continuous_a = Number(continuous?.[1]);
        if (!voltage_v || !frequency_hz || !positive(continuous_a)) return undefined;
        contacts[contact] = {
          voltage_v,
          frequency_hz,
          continuous_a,
          ...(ambient ? { attribute_conditions: { continuous_a: { ambient_c: ambient } } } : {}),
        };
      }
      continue;
    }
    const mode = label[1].toLowerCase() === 'inverter' ? 'inversion' : 'passthrough';
    const target = operating[mode] as Record<string, JsonValue> | undefined;
    if (!target) return undefined;
    const member = label[2].toLowerCase();
    if (member === 'timed output') {
      const timed = timedOutput(raw);
      if (!timed) return undefined;
      target.timed = timed as unknown as JsonValue;
    } else if (mode !== 'inversion') return undefined;
    else if (member === 'timed battery input') {
      const timed = timedInput(raw);
      if (!timed) return undefined;
      target.timed_dc = timed as unknown as JsonValue;
    } else {
      const voltage = member === 'regulated output voltage';
      const bounds = range(raw, voltage ? 'VAC' : 'Hz');
      if (!bounds) return undefined;
      target[voltage ? 'output_voltage_v' : 'output_frequency_hz'] = bounds;
    }
  }
  for (const [contact, { service, ambient }] of contactTimed) {
    const previous = contacts[contact];
    if (!previous) return undefined;
    contacts[contact] = {
      ...previous,
      service_transient: service,
      ...(ambient
        ? {
            attribute_conditions: {
              ...previous.attribute_conditions,
              service_transient: { ambient_c: ambient },
            },
          }
        : {}),
    };
  }
  if (!composeSplitDuty(facts.filter(splitDutyGroup), operating, owned)) return undefined;
  return Object.keys(contacts).length ? { contact_operating_ranges: contacts } : {};
}

function positive(value: number) {
  return Number.isFinite(value) && value > 0;
}

function timedOutput(raw: string): Service | undefined {
  const profile = new RegExp(
    `^${number}\\s*W[,;]\\s*${number}\\s*VA[,;]\\s*${number}\\s*A RMS for ${number}\\s*s; minimum repeat interval ${number}\\s*s$`,
    'i',
  ).exec(raw);
  if (!profile) return undefined;
  const [real_w, apparent_va, rms_a, duration_s, minimum_repeat_interval_s] = profile
    .slice(1)
    .map(Number);
  if (
    real_w > apparent_va ||
    ![real_w, apparent_va, rms_a, duration_s, minimum_repeat_interval_s].every(positive)
  )
    return undefined;
  return { real_w, apparent_va, rms_a, duration_s, minimum_repeat_interval_s };
}

function timedInput(raw: string): Input | undefined {
  const profile = new RegExp(
    `^([^;]+); minimum efficiency ${number}\\s*%; maximum current ${number}\\s*A$`,
    'i',
  ).exec(raw);
  if (!profile) return undefined;
  const voltage_v = range(profile[1].trim(), 'VDC');
  const minimum_efficiency = Number(profile[2]) / 100;
  const maximum_input_a = Number(profile[3]);
  return voltage_v &&
    positive(minimum_efficiency) &&
    minimum_efficiency <= 1 &&
    positive(maximum_input_a)
    ? { voltage_v, minimum_efficiency, maximum_input_a }
    : undefined;
}
