import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import { canonicalIdForIdentity } from './product-canonical-identity.js';
import { deterministicSerialize, type QualifiedFactArtifact } from './production-contracts.js';

export const TESTED_PROTECTION_COMPOSITION_REVISION = 'production-tested-protection.v1';

const idPattern = '[a-z0-9][a-z0-9._-]*';
const labelPattern = new RegExp(`^tested dc combination (${idPattern}): (.+)$`, 'i');
const identifier = new RegExp(`^${idPattern}$`, 'i');
const labelOf = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';

export function testedProtectionGroup(fact: QualifiedFactArtifact) {
  return labelPattern.exec(labelOf(fact))?.[1].toLowerCase();
}

type Publication = Extract<
  NonNullable<ComponentLibraryRecord['tested_dc_protection_combinations']>[number],
  { version: 'tested-dc-protection-combination.v2' }
>;

export function composeTestedProtection(
  facts: readonly QualifiedFactArtifact[],
  allowOwned: (fact: QualifiedFactArtifact) => boolean,
  sourceId: (fact: QualifiedFactArtifact) => string,
): Publication[] | undefined {
  const groups = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of facts) {
    const id = testedProtectionGroup(fact);
    if (!id || !allowOwned(fact)) return undefined;
    groups.set(id, [...(groups.get(id) ?? []), fact]);
  }
  const results = [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, group]) => composeTest(id, group, sourceId));
  return results.length && results.every((item) => item !== undefined) ? results : undefined;
}

function composeTest(
  id: string,
  group: readonly QualifiedFactArtifact[],
  sourceId: (fact: QualifiedFactArtifact) => string,
): Publication | undefined {
  const values = new Map<string, string>();
  const locations = new Map<string, object>();
  for (const fact of group) {
    const key = labelPattern.exec(labelOf(fact))![2].toLowerCase();
    const location = fact.evidence?.find(
      ({ role, locator }) => role === 'value' && locator,
    )?.locator;
    const raw = String(fact.metadata.raw_value).trim();
    if (!location || !raw || (values.has(key) && values.get(key) !== raw)) return undefined;
    if (fact.metadata.source_unit && !raw.endsWith(fact.metadata.source_unit)) return undefined;
    locations.set(deterministicSerialize(location), location);
    values.set(key, raw);
  }
  const take = (key: string) => {
    const value = values.get(key);
    values.delete(key);
    return value;
  };
  const slug = (key: string) => {
    const value = take(key);
    return value && identifier.test(value) ? value.toLowerCase() : undefined;
  };
  const amount = (key: string, unit: string) => {
    const text = take(key);
    const match = text && /^(\d+(?:\.\d+)?)\s*(\S+)$/.exec(text);
    const value = Number(match && match[1]);
    return match && match[2].toLowerCase() === unit && Number.isFinite(value) && value > 0
      ? value
      : undefined;
  };
  const range = (key: string, unit: string, signed = false) => {
    const text = take(key);
    const match = text && /^(-?\d+(?:\.\d+)?)\s*(?:to|–)\s*(-?\d+(?:\.\d+)?)\s*(\S+)$/i.exec(text);
    if (!match || match[3].toLowerCase() !== unit) return undefined;
    const [min, max] = [Number(match[1]), Number(match[2])];
    return Number.isFinite(min) && Number.isFinite(max) && min <= max && (signed || min > 0)
      ? { min, max }
      : undefined;
  };
  const contact = (side: 'upstream' | 'downstream'): Publication['upstream'] | undefined => {
    const manufacturer = take(side + ' manufacturer');
    const partNumber = take(side + ' part number');
    const relationship = slug(side + ' relationship');
    const suppliedPort = slug(side + ' supplied port');
    const polarity = take(side + ' polarity')?.toLowerCase();
    const poles = Number(take(side + ' series poles'));
    const rawHolderManufacturer = take(side + ' holder manufacturer');
    const rawHolderMpn = take(side + ' holder part number');
    if (
      !manufacturer ||
      !partNumber ||
      !relationship ||
      !suppliedPort ||
      (polarity !== 'positive' && polarity !== 'negative') ||
      !Number.isSafeInteger(poles) ||
      poles < 1 ||
      !!rawHolderManufacturer !== !!rawHolderMpn
    )
      return undefined;
    return {
      component_id: canonicalIdForIdentity({
        manufacturer,
        model: partNumber,
        manufacturer_part_number: partNumber,
      }),
      relationship_id: relationship,
      supplied_port_id: suppliedPort,
      polarity,
      poles_in_series: poles,
      ...(rawHolderManufacturer && rawHolderMpn
        ? {
            holder_model_id: canonicalIdForIdentity({
              manufacturer: rawHolderManufacturer,
              model: rawHolderMpn,
              manufacturer_part_number: rawHolderMpn,
            }),
          }
        : {}),
    };
  };
  const upstream = contact('upstream');
  const downstream = contact('downstream');
  const arrangement = slug('arrangement designation');
  const thermal = take('thermal state')?.toLowerCase();
  const behavior = take('behavior')?.toLowerCase();
  const credit = take('downstream interruption credit')?.toLowerCase();
  const ambient = range('ambient', '°c', true);
  const voltage = range('voltage', 'vdc');
  const current = range('prospective current', 'a');
  const timeConstant = range('time constant', 'ms');
  const clearingS = amount('maximum clearing time', 's');
  const clearingA2s = amount('maximum clearing integral', 'a²s');
  const letThroughPeak = amount('maximum let-through peak', 'a');
  const letThroughA2s = amount('maximum let-through integral', 'a²s');
  const withstandPeak = amount('maximum tested assembly peak withstand', 'a');
  const withstandA2s = amount('maximum tested assembly integral withstand', 'a²s');
  const conditions = [...values]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, statement]) => ({
      id: key.startsWith('condition ') ? key.slice('condition '.length) : '',
      statement,
    }));
  if (
    !upstream ||
    !downstream ||
    !arrangement ||
    thermal !== 'throughout application' ||
    (behavior !== 'backup' && behavior !== 'selective') ||
    (credit !== undefined && credit !== 'permitted') ||
    !ambient ||
    !voltage ||
    !current ||
    !timeConstant ||
    !clearingS ||
    !clearingA2s ||
    !letThroughPeak ||
    !letThroughA2s ||
    !withstandPeak ||
    !withstandA2s ||
    !conditions.length ||
    !conditions.every((item) => identifier.test(item.id))
  )
    return undefined;
  return {
    version: 'tested-dc-protection-combination.v2',
    id,
    source_ref_ids: [sourceId(group[0])],
    locator: deterministicSerialize(
      [...locations].sort(([a], [b]) => a.localeCompare(b)).map(([, location]) => location),
    ),
    upstream,
    downstream,
    tested_arrangement: { id: arrangement, conditions },
    thermal_state: 'throughout_application',
    ambient_c: ambient,
    voltage_v: voltage,
    prospective_a: current,
    dc_time_constant_ms: timeConstant,
    behavior,
    ...(credit === 'permitted' ? { permits_downstream_interruption_credit: true } : {}),
    clearing: { maximum_s: clearingS, maximum_a2s: clearingA2s },
    let_through: { maximum_peak_a: letThroughPeak, maximum_a2s: letThroughA2s },
    tested_assembly_withstand: { maximum_peak_a: withstandPeak, maximum_a2s: withstandA2s },
  };
}
