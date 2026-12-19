import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import type { QualifiedFactArtifact } from './production-contracts.js';

type Profile = NonNullable<ComponentLibraryRecord['ac_equipment']>;
type Residual = NonNullable<Profile['residual']>;
const label = /^ac differential protection (line 1|line 2): (.+)$/i;
const identifier = /^[a-z0-9][a-z0-9._-]*$/i;
export const lineResidualParts = (fact: QualifiedFactArtifact) => {
  const match = label.exec(fact.metadata.source_label?.trim().toLowerCase() ?? '');
  if (match)
    return { line: match[1] === 'line 1' ? ('l1' as const) : ('l2' as const), member: match[2] };
};

/** The ambient suffix conditions the exact AC carry assertion on its row. */
export function readAcCarryScope(raw: string, supported: boolean) {
  const suffix =
    supported && /;\s*ambient\s+(-?\d+(?:\.\d+)?)\s+to\s+(-?\d+(?:\.\d+)?)\s*°c$/i.exec(raw);
  if (!suffix) return { text: raw };
  const min = Number(suffix[1]);
  const max = Number(suffix[2]);
  return Number.isFinite(min) && Number.isFinite(max) && min <= max
    ? { text: raw.slice(0, suffix.index), ambient: { min, max } }
    : undefined;
}

/** A two-wire differential application owns its sensed line, neutral and two
 * opened paths. The PE route and absence of a downstream bond remain fitted
 * premises. It cannot qualify a line-to-line load. */
export function composeLineNeutralResidual(
  rows: readonly QualifiedFactArtifact[],
  sourceRef: string,
  owned: (fact: QualifiedFactArtifact) => boolean,
  scopedCarry = false,
): Residual | undefined {
  const members = new Map<string, string>();
  for (const row of rows) {
    const member = lineResidualParts(row)?.member;
    const text = String(row.metadata.raw_value).trim().toLowerCase();
    if (
      !member ||
      !owned(row) ||
      !text ||
      (row.metadata.source_unit && !text.endsWith(row.metadata.source_unit.toLowerCase())) ||
      (members.has(member) && members.get(member) !== text)
    )
      return undefined;
    members.set(member, text);
  }
  const id = (member: string) => {
    const value = members.get(member);
    return value && identifier.test(value) ? value : undefined;
  };
  const relationship_id = id('opened line contact');
  const neutral_relationship_id = id('opened neutral contact');
  const line_point_id = id('sensed line terminal');
  const neutral_point_id = id('sensed neutral terminal');
  const voltage_v = range(members.get('operating voltage'), 'vac');
  const frequency_hz = range(members.get('operating frequency'), 'hz');
  const carrying = readAcCarryScope(members.get('continuous current') ?? '', scopedCarry);
  const continuous_a = amount(carrying?.text, 'a rms');
  const maximum_trip_current_ma = amount(members.get('maximum trip current'), 'ma');
  const test_current_ma = range(members.get('test current window'), 'ma');
  const maximum_trip_s = amount(members.get('maximum trip time'), 's');
  if (
    members.size !== 12 ||
    members.get('sensor wiring') !== 'differential line and neutral' ||
    members.get('test waveform') !== 'sinusoidal ac' ||
    !relationship_id ||
    !neutral_relationship_id ||
    relationship_id === neutral_relationship_id ||
    !line_point_id ||
    !neutral_point_id ||
    line_point_id === neutral_point_id ||
    !voltage_v ||
    !frequency_hz ||
    !continuous_a ||
    !maximum_trip_current_ma ||
    !test_current_ma ||
    !maximum_trip_s
  )
    return undefined;
  return {
    protective_function: 'residual_current',
    relationship_id,
    source_ref_ids: [sourceRef],
    maximum_trip_current_ma,
    application: {
      sensing: 'differential_line_neutral',
      line_point_id,
      neutral_point_id,
      neutral_relationship_id,
      voltage_v,
      frequency_hz,
      continuous_a,
      ...(carrying?.ambient ? { continuous_conditions: { ambient_c: carrying.ambient } } : {}),
      test_waveform: 'sinusoidal_ac',
      test_current_ma,
      maximum_trip_s,
    },
  };
}

const numeric = '(\\d+(?:\\.\\d+)?)';
function amount(raw: string | undefined, unit: string) {
  const value = Number(new RegExp(`^${numeric}\\s*${unit}$`, 'i').exec(raw ?? '')?.[1]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function range(raw: string | undefined, unit: string) {
  const parsed = new RegExp(`^${numeric}\\s*(?:to|–)\\s*${numeric}\\s*${unit}$`, 'i').exec(
    raw ?? '',
  );
  const min = Number(parsed?.[1]);
  const max = Number(parsed?.[2]);
  return Number.isFinite(min) && Number.isFinite(max) && min > 0 && min <= max
    ? { min, max }
    : undefined;
}
