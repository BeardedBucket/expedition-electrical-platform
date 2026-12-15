import type { CapabilityType } from '@expedition/engineering-core';
import { canonicalIdForIdentity } from './product-canonical-identity.js';
import { deterministicSerialize, type QualifiedFactArtifact } from './production-contracts.js';

const named = {
  required_accessories: /^required accessory ([a-z0-9][a-z0-9._-]*)$/i,
  required_converters: /^required converter ([a-z0-9][a-z0-9._-]*)$/i,
  interfaces: /^interface designation ([a-z0-9][a-z0-9._-]*)$/i,
  unsupported_capabilities: /^function not provided: (.+)$/i,
};
const unavailableFunctions = {
  'energy storage': 'energy_storage',
  'power generation': 'generation',
  'ac pass-through': 'ac_transfer',
  'ac inversion': 'inversion',
  'battery charging': 'charging',
  'dc-to-dc conversion': 'dc_to_dc_conversion',
  'solar conversion': 'solar_energy_conversion',
  monitoring: 'monitoring',
  communication: 'communication',
  control: 'control',
  distribution: 'distribution',
  'load consumption': 'load_consumption',
} as const satisfies Record<string, CapabilityType>;

export type PublicationDeclaration = keyof typeof named;
export const productDeclarationTargets = Object.keys(named) as PublicationDeclaration[];
export const isProductDeclarationTarget = (target: string): target is PublicationDeclaration =>
  Object.hasOwn(named, target);
export const unsupportedFunction = (fact: QualifiedFactArtifact) => {
  const service = named.unsupported_capabilities
    .exec(fact.metadata.source_label?.trim() ?? '')?.[1]
    .toLowerCase();
  return service && unavailableFunctions[service as keyof typeof unavailableFunctions];
};
export const publicationDeclaration = (
  target: PublicationDeclaration,
  fact: QualifiedFactArtifact,
) => named[target].test(fact.metadata.source_label?.trim() ?? '');

/** These are whole-product statements. A port inventory, present socket or
 * missing function row cannot assert that a function is unavailable. An exact
 * companion requirement records the manufacturer's dependency, independently
 * of whether the project selected, wired or purchased the companion. */
export function composePublicationDeclarations(
  target: PublicationDeclaration,
  facts: readonly QualifiedFactArtifact[],
  owned: (fact: QualifiedFactArtifact) => boolean,
) {
  const parts = new Map<string, string | { id: string; name: string }>();
  let complete = target === 'unsupported_capabilities';
  for (const fact of facts) {
    const match = named[target].exec(fact.metadata.source_label?.trim() ?? '');
    const value = String(fact.metadata.raw_value).trim();
    if (!match || !value || fact.metadata.source_unit || !owned(fact)) return undefined;
    const key = match[1].toLowerCase();
    if (target !== 'unsupported_capabilities' && key === 'inventory') {
      if (!/^complete list$/i.test(value)) return undefined;
      complete = true;
      continue;
    }
    let member;
    if (target === 'unsupported_capabilities') {
      member = unsupportedFunction(fact);
      if (!member || !/^not provided$/i.test(value)) return undefined;
    } else if (target === 'interfaces') {
      member = value;
    } else {
      const companion =
        /^manufacturer ([^;]+); model ([^;]+); (?:order code|part) ([a-z0-9][a-z0-9._-]*)$/i.exec(
          value,
        );
      if (!companion) return undefined;
      const [, manufacturer, model, part] = companion;
      if (!manufacturer.trim() || !model.trim()) return undefined;
      member = {
        id: canonicalIdForIdentity({
          manufacturer: manufacturer.trim(),
          model: model.trim(),
          manufacturer_part_number: part,
        }),
        name: model.trim(),
      };
    }
    const previous = parts.get(key);
    if (
      previous !== undefined &&
      deterministicSerialize(previous) !== deterministicSerialize(member)
    )
      return undefined;
    parts.set(key, member);
  }
  const unique = new Map(
    [...parts.values()].map((member) => [typeof member === 'string' ? member : member.id, member]),
  );
  // The compatibility reader treats an admitted list as a closed inventory.
  // Specific requirements in a partial publication remain review evidence.
  return complete
    ? [...unique.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, member]) => member)
    : undefined;
}
