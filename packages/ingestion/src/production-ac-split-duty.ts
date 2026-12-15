import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import type { JsonValue } from './contracts.js';
import { composePhaseLineLimits } from './production-ac-split-phase.js';
import type { QualifiedFactArtifact } from './production-contracts.js';

type Equipment = NonNullable<ComponentLibraryRecord['ac_equipment']>;
type Assistance = NonNullable<Equipment['power_assist']>;
type Charging = NonNullable<Equipment['charging']>;
const kind = /^split ac (assist boundary|timed assist|assist fault isolation|charger): (.+)$/i;
const label = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';
const pairs = new Map([
  ['l1 to neutral', 'l1_neutral'],
  ['l2 to neutral', 'l2_neutral'],
  ['line to line', 'l1_l2'],
] as const);
type PairName = 'l1 to neutral' | 'l2 to neutral' | 'line to line';

export function splitDutyGroup(fact: QualifiedFactArtifact) {
  const [, group, member] = kind.exec(label(fact)) ?? [];
  if (!group) return undefined;
  return (
    'duty.split.' +
    group.toLowerCase() +
    (group.toLowerCase() === 'charger' ? '.' + member.toLowerCase() : '')
  );
}

function pairList(text: string | undefined) {
  const names = text?.split(/\s*,\s*/).map((item) => pairs.get(item as PairName));
  return names?.length &&
    names.every((item) => item !== undefined) &&
    new Set(names).size === names.length
    ? names.sort()
    : undefined;
}

/** Each row group gives one distinct rating. The independent named path and
 * fitted wiring remain mandatory when these normal and fault limits are used. */
export function composeSplitDuty(
  facts: readonly QualifiedFactArtifact[],
  operating: Record<string, JsonValue>,
  owned: (fact: QualifiedFactArtifact) => boolean,
) {
  const rows = new Map<string, Map<string, string>>();
  for (const fact of facts) {
    const parts = kind.exec(label(fact).toLowerCase());
    if (!parts || !owned(fact) || fact.metadata.source_unit) return false;
    const [, group, member] = parts;
    const value = String(fact.metadata.raw_value).trim().toLowerCase();
    const values = rows.get(group) ?? new Map<string, string>();
    if (!value || (values.has(member) && values.get(member) !== value)) return false;
    values.set(member, value);
    rows.set(group, values);
  }

  const assist = operating.power_assist as unknown as Assistance | undefined;
  const charge = operating.charging as unknown as Charging | undefined;
  const bounds = rows.get('assist boundary');
  const timed = rows.get('timed assist');
  const isolation = rows.get('assist fault isolation');
  const charger = rows.get('charger');
  let split_phase: Assistance['split_phase'];
  let timed_split_phase: Assistance['timed_split_phase'];
  let input_fault_isolation: Assistance['input_fault_isolation'];

  if (bounds) {
    const external_input = composePhaseLineLimits(bounds.get('external input'));
    const supplement = composePhaseLineLimits(bounds.get('inverter contribution'));
    const combined_output = composePhaseLineLimits(bounds.get('combined output'));
    if (!assist || !external_input || !supplement || !combined_output || bounds.size !== 3)
      return false;
    split_phase = { external_input, supplement, combined_output };
  }
  if (timed) {
    const source = timed.get('external source');
    const load_connections = pairList(timed.get('load connections'));
    const duration_s = number(timed.get('maximum duration'), 's');
    const minimum_repeat_interval_s = number(timed.get('minimum repeat interval'), 's');
    if (
      !assist ||
      !split_phase ||
      !(source === 'shore' || source === 'generator') ||
      !assist.external_sources.includes(source) ||
      !load_connections ||
      !duration_s ||
      !minimum_repeat_interval_s ||
      minimum_repeat_interval_s <= duration_s ||
      timed.get('external response') !== 'continuous source envelope' ||
      timed.get('charger response') !== 'already disabled' ||
      timed.size !== 6
    )
      return false;
    timed_split_phase = {
      source,
      load_connections,
      duration_s,
      minimum_repeat_interval_s,
      external_response: 'continuous_source_envelope',
      charger_response: 'already_disabled',
    };
  }
  if (isolation) {
    input_fault_isolation = faultIsolation(
      isolation,
      operating.passthrough as { path_id?: string } | undefined,
    );
    if (!assist || !input_fault_isolation) return false;
  }
  if (assist)
    operating.power_assist = {
      ...assist,
      ...(split_phase ? { split_phase } : {}),
      ...(timed_split_phase ? { timed_split_phase } : {}),
      ...(input_fault_isolation ? { input_fault_isolation } : {}),
    } as unknown as JsonValue;
  if (charger) {
    const input_connections = pairList(charger.get('input connections'));
    const currentShape = charger.get('input current waveform');
    if (
      !charge ||
      (charger.has('input connections') && !input_connections) ||
      (currentShape !== undefined && currentShape !== 'sinusoidal in phase with voltage') ||
      charger.size !== Number(input_connections !== undefined) + Number(currentShape !== undefined)
    )
      return false;
    operating.charging = {
      ...charge,
      ...(input_connections ? { input_connections } : {}),
      ...(currentShape ? { linear_input_current: 'sinusoidal_in_phase_with_voltage' } : {}),
    } as unknown as JsonValue;
  }
  return true;
}

const token = '(\\d+(?:\\.\\d+)?)';
function number(raw: string | undefined, unit: string) {
  const value = Number(new RegExp(`^${token}\\s*${unit}$`, 'i').exec(raw ?? '')?.[1]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function range(raw: string | undefined, unit: string) {
  const match = new RegExp(`^${token}\\s*(?:to|–)\\s*${token}\\s*${unit}$`, 'i').exec(raw ?? '');
  const min = Number(match?.[1]);
  const max = Number(match?.[2]);
  return Number.isFinite(min) && Number.isFinite(max) && min > 0 && min <= max
    ? { min, max }
    : undefined;
}

function faultIsolation(
  rows: ReadonlyMap<string, string>,
  bypass: { path_id?: string } | undefined,
): Assistance['input_fault_isolation'] {
  const path = rows.get('bypass path');
  const contacts = rows.get('isolated bypass contacts')?.split(/\s*,\s*/);
  const voltage_v = range(rows.get('rated voltage'), 'vac');
  const frequency_hz = range(rows.get('rated frequency'), 'hz');
  const input_prospective_a = range(rows.get('input prospective current'), 'a rms');
  const output_prospective_a = range(rows.get('output prospective current'), 'a rms');
  const maximum_clearing_s = number(rows.get('maximum clearing time'), 's');
  const inputPf = range(rows.get('input test power factor'), 'pf');
  const outputPf = range(rows.get('output test power factor'), 'pf');
  if (
    !path ||
    path !== bypass?.path_id ||
    !contacts ||
    ![2, 3].includes(contacts.length) ||
    !contacts.every((id) => /^[a-z0-9][a-z0-9._-]*$/.test(id)) ||
    new Set(contacts).size !== contacts.length ||
    rows.get('response') !== 'blocks output fault current at input' ||
    !voltage_v ||
    !frequency_hz ||
    !input_prospective_a ||
    !output_prospective_a ||
    !maximum_clearing_s ||
    !inputPf ||
    inputPf.max > 1 ||
    !outputPf ||
    outputPf.max > 1 ||
    rows.get('test basis') !== 'published rms power-factor test' ||
    rows.size !== 11
  )
    return undefined;
  return {
    response: 'blocks_output_fault_current_at_input',
    bypass_path_id: path,
    relationship_ids:
      contacts.length === 2 ? [contacts[0], contacts[1]] : [contacts[0], contacts[1], contacts[2]],
    voltage_v,
    frequency_hz,
    input_prospective_a,
    output_prospective_a,
    maximum_clearing_s,
    input_fault_conditions: { power_factor: inputPf, dynamics: 'published_rms_pf_test_conditions' },
    output_fault_conditions: {
      power_factor: outputPf,
      dynamics: 'published_rms_pf_test_conditions',
    },
  };
}
