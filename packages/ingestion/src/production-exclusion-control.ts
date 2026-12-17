import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import { canonicalIdForIdentity } from './product-canonical-identity.js';
import type { QualifiedFactArtifact } from './production-contracts.js';

export const EXCLUSION_CONTROL_COMPOSITION_REVISION = 'production-exclusion-control.v1';

type Control = NonNullable<ComponentLibraryRecord['operating_exclusion_controls']>[number];
const id = '[a-z0-9][a-z0-9._-]*';
const identifier = new RegExp(`^${id}$`, 'i');
const label = new RegExp(`^exclusion control (${id}): (.+)$`, 'i');
const coupling = new RegExp(`^coupling (${id}) (manufacturer|part number|relationship)$`);
const state = new RegExp(`^state (${id})$`);

export function exclusionControlGroup(fact: QualifiedFactArtifact) {
  return label.exec(fact.metadata.source_label?.trim() ?? '')?.[1].toLowerCase();
}

export function composeExclusionControls(
  facts: readonly QualifiedFactArtifact[],
  allowOwned: (fact: QualifiedFactArtifact) => boolean,
  sourceRefId: string,
): Control[] | undefined {
  const controls = new Map<string, Map<string, string>>();
  for (const fact of facts) {
    const matched = label.exec(fact.metadata.source_label?.trim() ?? '');
    const value = String(fact.metadata.raw_value).trim();
    if (!matched || !value || fact.metadata.source_unit || !allowOwned(fact)) return undefined;
    const key = matched[1].toLowerCase();
    const member = matched[2].toLowerCase();
    const members = controls.get(key) ?? new Map<string, string>();
    const prior = members.get(member);
    if (prior !== undefined && prior !== value) return undefined;
    members.set(member, value);
    controls.set(key, members);
  }
  const components = [...controls]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, members]) => control(key, members, sourceRefId));
  return components.length && components.every((item) => item !== undefined)
    ? components
    : undefined;
}

function control(
  key: string,
  members: Map<string, string>,
  sourceRefId: string,
): Control | undefined {
  const rawKind = members.get('control kind')?.toLowerCase();
  const complete = members.get('state coverage')?.toLowerCase();
  // Scheduled cases can reduce duty only if the publication owns every
  // enabled-output state, including any valid active combination.
  if (
    complete !== 'all permitted states' ||
    (rawKind !== 'manufacturer modes' && rawKind !== 'interlock' && rawKind !== 'load control')
  )
    return undefined;
  const kind =
    rawKind === 'manufacturer modes'
      ? 'manufacturer_modes'
      : rawKind === 'load control'
        ? 'load_control'
        : 'interlock';
  members.delete('control kind');
  members.delete('state coverage');
  const states: Control['states'][number][] = [];
  const couplings = new Map<string, Record<string, string>>();
  for (const [member, raw] of members) {
    const namedState = state.exec(member);
    if (namedState) {
      const outputs =
        raw.toLowerCase() === 'none' ? [] : raw.split(',').map((item) => item.trim().toLowerCase());
      if (
        outputs.some((item) => !identifier.test(item)) ||
        new Set(outputs).size !== outputs.length
      )
        return undefined;
      states.push({ id: namedState[1], enabled_outputs: outputs.sort() });
      continue;
    }
    const namedPart = coupling.exec(member);
    if (!namedPart || kind !== 'interlock') return undefined;
    const [, output, part] = namedPart;
    couplings.set(output, { ...couplings.get(output), [part]: raw });
  }
  const paired = [...couplings]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([output_id, { manufacturer, relationship, 'part number': part }]) => {
      if (!manufacturer || !part || !relationship || !identifier.test(relationship))
        return undefined;
      const component_id = canonicalIdForIdentity({
        manufacturer,
        model: part,
        manufacturer_part_number: part,
      });
      return { output_id, component_id, relationship_id: relationship.toLowerCase() };
    });
  if (
    states.length < 2 ||
    (couplings.size &&
      (couplings.size < 2 ||
        !paired.every((item) => item !== undefined) ||
        states.some(({ enabled_outputs }) =>
          enabled_outputs.some((output) => !couplings.has(output)),
        )))
  )
    return undefined;
  return {
    id: key,
    kind,
    source_ref_ids: [sourceRefId],
    states: states.sort((a, b) => a.id.localeCompare(b.id)),
    ...(paired.length
      ? { captive_key: { couplings: paired as NonNullable<Control['captive_key']>['couplings'] } }
      : {}),
  };
}
