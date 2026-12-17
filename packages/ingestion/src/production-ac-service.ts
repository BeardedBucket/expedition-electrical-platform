import type { JsonValue } from './contracts.js';
import { deterministicSerialize, type QualifiedFactArtifact } from './production-contracts.js';

export const AC_OPERATION_COMPOSITION_REVISION = 'production-ac-operation.v1';
const name = '[a-z0-9][a-z0-9._-]*';
const field =
  /^(?:ac )?(pass-through|transfer|inverter|charger|power assist|shared ac input)\s*[:–-]\s*(.+)$/i;
export const isAcOperationObservation = (fact: QualifiedFactArtifact) =>
  field.test(fact.metadata.source_label?.trim() ?? '');

const number = '(\\d+(?:\\.\\d+)?)';
const identifier = new RegExp(`^${name}$`, 'i');
function positive(raw: string, unit: string) {
  const match = new RegExp(`^${number}\\s*${unit}$`, 'i').exec(raw);
  const value = Number(match?.[1]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function interval(raw: string, unit: string) {
  const match = new RegExp(
    `^${number}\\s*(?:${unit}\\s*)?(?:to|[–-])\\s*${number}\\s*${unit}$`,
    'i',
  ).exec(raw);
  const [min, max] = [Number(match?.[1]), Number(match?.[2])];
  return Number.isFinite(min) && Number.isFinite(max) && min > 0 && min <= max
    ? { min, max }
    : undefined;
}

function loadRating(raw: string) {
  const match = new RegExp(
    `^${number}\\s*W\\s*[,;]\\s*${number}\\s*VA\\s*[,;]\\s*${number}\\s*(?:A RMS|Arms)$`,
    'i',
  ).exec(raw);
  const [real_w, apparent_va, rms_a] = [Number(match?.[1]), Number(match?.[2]), Number(match?.[3])];
  return [real_w, apparent_va, rms_a].every((v) => Number.isFinite(v) && v > 0) &&
    real_w <= apparent_va
    ? { real_w, apparent_va, rms_a }
    : undefined;
}

function efficiency(text: string) {
  const pct = positive(text, '%');
  return pct !== undefined && pct <= 100 ? pct / 100 : undefined;
}

const path = (s: string) => (identifier.test(s) ? s.toLowerCase() : undefined);
const vac = (s: string) => interval(s, 'VAC');
const vdc = (s: string) => interval(s, 'VDC');
const hz = (s: string) => interval(s, 'Hz');
const labelReader =
  <T extends JsonValue>(pattern: RegExp, result: T) =>
  (text: string) =>
    pattern.test(text) ? result : undefined;
const pf = (text: string) => {
  const n = /^0?\.\d+$|^1(?:\.0+)?$/.test(text) ? Number(text) : NaN;
  return n > 0 && n <= 1 ? n : undefined;
};

const operatingFields = {
  'pass-through': {
    path: ['path_id', path],
    'continuous rating': ['continuous', loadRating],
    'input voltage': ['input_voltage_v', vac],
    'input frequency': ['input_frequency_hz', hz],
  },
  inverter: {
    path: ['path_id', path],
    'continuous rating': ['continuous', loadRating],
    'battery voltage': ['dc_voltage_v', vdc],
    'maximum battery current': ['maximum_dc_a', (s: string) => positive(s, 'A')],
    'fixed efficiency': ['efficiency', efficiency],
  },
  charger: {
    path: ['path_id', path],
    'continuous input rating': ['input', loadRating],
    'input voltage': ['input_voltage_v', vac],
    'input frequency': ['input_frequency_hz', hz],
    'input power factor': ['input_power_factor', pf],
    'battery voltage': ['dc_voltage_v', vdc],
    'maximum charge current': ['maximum_output_a', (s: string) => positive(s, 'A')],
    'maximum charge power': ['maximum_output_w', (s: string) => positive(s, 'W')],
    'fixed efficiency': ['efficiency', efficiency],
    'voltage regulation': [
      'regulation',
      (s: string) => {
        const match = new RegExp(
          `^(bulk|absorption|float) at ${number}\\s*VDC; reverse current (blocked|unresolved)$`,
          'i',
        ).exec(s);
        const voltage = Number(match?.[2]);
        return match && Number.isFinite(voltage) && voltage > 0
          ? {
              stage: match[1].toLowerCase(),
              voltage_target_v: voltage,
              reverse_current_blocking: /^blocked$/i.test(match[3]) ? 'confirmed' : 'unresolved',
            }
          : undefined;
      },
    ],
    'shared input response': [
      'shared_input_response',
      labelReader(/^reduces charging when ac input is limited$/i, 'reduce_charge'),
    ],
  },
  'power assist': {
    mode: ['mode_id', path],
    'external sources': [
      'external_sources',
      (s: string) => {
        const sources = s.toLowerCase().split(/\s*(?:,|\band\b)\s*/);
        return sources.every((item) => /^(?:shore|generator)$/.test(item)) &&
          new Set(sources).size === sources.length
          ? sources.sort()
          : undefined;
      },
    ],
    'input voltage': ['input_voltage_v', vac],
    'input frequency': ['input_frequency_hz', hz],
    synchronization: [
      'synchronization',
      labelReader(/^tracks the selected external source$/i, 'tracks_selected_external_source'),
    ],
    export: [
      'export_control',
      labelReader(/^prevents reverse power flow$/i, 'prevents_reverse_power'),
    ],
    'charger response': [
      'charging_response',
      labelReader(/^reduces charging and restores it after assistance$/i, 'reduce_then_restore'),
    ],
    'external input rating': ['external_input', loadRating],
    'inverter contribution': ['supplement', loadRating],
    'combined output rating': ['combined_output', loadRating],
    'current injection': [
      'injection',
      (s: string) => {
        const match = new RegExp(
          `^in phase at the output terminals; inverter path (${name}); charger path (${name}); bypass path (${name}); output (.+)$`,
          'i',
        ).exec(s);
        const output_voltage_v = match?.[4] && vac(match[4]);
        return match && output_voltage_v
          ? {
              relationship: 'in_phase_current_at_output_terminals',
              inverter_path_id: match[1].toLowerCase(),
              charger_path_id: match[2].toLowerCase(),
              bypass_path_id: match[3].toLowerCase(),
              output_voltage_v,
            }
          : undefined;
      },
    ],
  },
  'shared ac input': {
    'continuous rating': ['continuous', loadRating],
  },
} as const satisfies Record<
  string,
  Record<string, readonly [string, (s: string) => JsonValue | undefined]>
>;

type Operation = keyof typeof operatingFields;
const targetKeys: Record<Operation, string> = {
  'pass-through': 'passthrough',
  inverter: 'inversion',
  charger: 'charging',
  'power assist': 'power_assist',
  'shared ac input': 'shared_input',
};

export const acOperationGroup = (fact: QualifiedFactArtifact) => {
  const zone = field.exec(fact.metadata.source_label?.trim() ?? '')?.[1].toLowerCase();
  return (zone === 'transfer' ? 'pass-through' : zone) as Operation | undefined;
};

/** Different AC boundaries can carry different watt, VA and current limits.
 * Keep these on the named port/path. No transfer path or AC bond is inferred
 * from a device role, and a missing mode cannot borrow a neighboring rating. */
export function composeAcOperation(
  facts: readonly QualifiedFactArtifact[],
  owned: (fact: QualifiedFactArtifact) => boolean,
): Record<string, JsonValue> | undefined {
  const groups = new Map<Operation, Record<string, JsonValue>>();
  for (const fact of facts) {
    const group = acOperationGroup(fact);
    const key = field.exec(fact.metadata.source_label?.trim() ?? '')?.[2].toLowerCase();
    if (!group || !key || !owned(fact) || fact.metadata.source_unit) return;
    const rules: Record<string, readonly [string, (s: string) => JsonValue | undefined]> =
      operatingFields[group];
    const rule = Object.hasOwn(rules, key) ? rules[key] : undefined;
    const text = String(fact.metadata.raw_value).trim();
    const value = rule?.[1](text);
    if (!rule || value === undefined) return;
    const [member] = rule;
    const members = groups.get(group) ?? {};
    if (
      Object.hasOwn(members, member) &&
      deterministicSerialize(members[member]) !== deterministicSerialize(value)
    )
      return;
    members[member] = value;
    groups.set(group, members);
  }
  const result: Record<string, JsonValue> = {};
  for (const [group, members] of groups) {
    if (
      Object.values(operatingFields[group]).some(
        ([member]) =>
          !(group === 'charger' && member === 'shared_input_response') &&
          !(group === 'power assist' && member === 'injection') &&
          !Object.hasOwn(members, member),
      )
    )
      return;
    const { continuous, ...other } = members;
    result[targetKeys[group]] =
      group === 'shared ac input'
        ? continuous
        : { ...other, ...(continuous as Record<string, JsonValue> | undefined) };
  }
  return result;
}
