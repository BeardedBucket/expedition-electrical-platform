import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import { deterministicSerialize, type QualifiedFactArtifact } from './production-contracts.js';

export const CONTACT_CARRY_COMPOSITION_REVISION = 'production-contact-carry.v1';
type Profile = Extract<
  NonNullable<ComponentLibraryRecord['conditional_engineering']>,
  { kind: 'contact_carry' }
>;
const label =
  /^contact carry ([a-z0-9][a-z0-9._-]*): (continuous current|cable for full rating|conductors at each terminal|tightening torque|terminal stack|mounting positions|largest conductor|maximum conductor area|intermittent duty|cranking duty)$/i;
const gauge = /^([1-9]\d*(?:\/0)?)\s*AWG$/i;
const sourceLabel = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';
export const isContactCarryFact = (fact: QualifiedFactArtifact) => label.test(sourceLabel(fact));

/** This rating is conditioned on the actual ordered hardware stack, gauge,
 * conductor count, mount and torque. A missing condition cannot grant a flat
 * current limit or authorize a different size. Timed publication rows supply
 * no continuous carry, fault-interruption or repetitive-duty authority.
 */
export function composeContactCarry(
  facts: readonly QualifiedFactArtifact[],
  source: (fact: QualifiedFactArtifact) => string,
  owned: (fact: QualifiedFactArtifact) => boolean,
  independent = false,
): Profile | undefined {
  const observations = new Map<string, string>();
  const locators = new Map<string, object>();
  const anchor = facts[0];
  const relationship = anchor && label.exec(sourceLabel(anchor))?.[1].toLowerCase();
  if (!anchor || !relationship || !anchor.metadata.applicability.value) return undefined;
  for (const fact of facts) {
    const match = label.exec(sourceLabel(fact));
    const raw = String(fact.metadata.raw_value).trim().toLowerCase();
    const member = match?.[2].toLowerCase();
    const location = fact.evidence?.find(
      ({ role, locator }) => role === 'value' && locator,
    )?.locator;
    if (
      match?.[1].toLowerCase() !== relationship ||
      !member ||
      !raw ||
      !location ||
      !owned(fact) ||
      fact.metadata.applicability.value !== anchor.metadata.applicability.value ||
      (fact.metadata.source_unit && !raw.endsWith(fact.metadata.source_unit.toLowerCase())) ||
      (observations.has(member) && observations.get(member) !== raw)
    )
      return undefined;
    observations.set(member, raw);
    locators.set(deterministicSerialize(location), location);
  }
  const raw = (key: string) => observations.get(key) ?? '';
  const positive = (value: number) => Number.isFinite(value) && value > 0;
  const current = Number(/^(\d+(?:\.\d+)?)\s*a$/i.exec(raw('continuous current'))?.[1]);
  const wire = gauge.exec(raw('cable for full rating'))?.[1];
  const count = Number(/^([1-9]\d*)\s*conductors?$/i.exec(raw('conductors at each terminal'))?.[1]);
  const torque = Number(/^(\d+(?:\.\d+)?)\s*n[·.]m$/i.exec(raw('tightening torque'))?.[1]);
  const names = (input: string, delimiter: RegExp) => {
    const tokens = input.split(delimiter).map((item) => item.trim());
    return tokens.every(
      (value) =>
        /^[a-z][a-z0-9]*(?:[ _-][a-z0-9]+)*$/.test(value) &&
        !['none', 'unknown', 'not stated', 'not applicable'].includes(value),
    )
      ? tokens.map((token) => token.replace(/ /g, '_'))
      : undefined;
  };
  const stack = names(raw('terminal stack'), /\s*(?:→|>)\s*/);
  const mounting = names(raw('mounting positions'), /\s*,\s*/);
  const maxWire = gauge.exec(raw('largest conductor'))?.[1];
  const maxArea = Number(/^(\d+(?:\.\d+)?)\s*mm[²2]$/i.exec(raw('maximum conductor area'))?.[1]);
  const timed: NonNullable<Profile['timed_publication']>[number][] = [];
  for (const duty of ['intermittent', 'cranking'] as const) {
    const entry = observations.get(duty + ' duty');
    if (entry === undefined) continue;
    const parsed = /^(\d+(?:\.\d+)?)\s*a for (\d+(?:\.\d+)?)\s*s$/i.exec(entry);
    const current_a = Number(parsed?.[1]);
    const duration_s = Number(parsed?.[2]);
    if (!positive(current_a) || !positive(duration_s)) return undefined;
    timed.push({ current_a, duration_s, duty });
  }
  if (
    !positive(current) ||
    ((!independent || observations.has('cable for full rating')) && !wire) ||
    ((!independent || observations.has('conductors at each terminal')) &&
      (!Number.isSafeInteger(count) || !positive(count))) ||
    ((!independent || observations.has('tightening torque')) && !positive(torque)) ||
    ((!independent || observations.has('terminal stack')) && !stack) ||
    ((!independent || observations.has('mounting positions')) && !mounting) ||
    (observations.has('largest conductor') && !maxWire) ||
    (observations.has('maximum conductor area') && !positive(maxArea))
  )
    return undefined;
  return {
    kind: 'contact_carry',
    model: anchor.metadata.applicability.value,
    source_ref_id: source(anchor),
    locator: deterministicSerialize(
      [...locators].sort(([a], [b]) => a.localeCompare(b)).map(([, location]) => location),
    ),
    relationship_id: relationship,
    continuous_a: current,
    ...(wire ? { wire_awg: wire } : {}),
    ...(positive(count) ? { conductors_per_terminal: count } : {}),
    ...(positive(torque) ? { torque_nm: torque } : {}),
    ...(stack ? { terminal_stack: stack } : {}),
    ...(mounting ? { mounting } : {}),
    ...(!independent || timed.length ? { timed_publication: timed } : {}),
    ...(maxWire || positive(maxArea)
      ? {
          terminal_compatibility: {
            ...(maxWire ? { maximum_awg: maxWire } : {}),
            ...(positive(maxArea) ? { maximum_area_mm2: maxArea } : {}),
          },
        }
      : {}),
  };
}
