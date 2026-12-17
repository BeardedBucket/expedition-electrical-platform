import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import { deterministicSerialize, type QualifiedFactArtifact } from './production-contracts.js';

type Connector = NonNullable<ComponentLibraryRecord['physical_connectors']>[number];
type Association = NonNullable<ComponentLibraryRecord['physical_connector_associations']>[number];
const id = '[a-z0-9][a-z0-9._-]*';
const declaration = new RegExp(`^physical connector (${id}): (family|panel marking)$`, 'i');
const association = new RegExp(`^connector mounting (${id}): attached interface$`, 'i');
const named = new RegExp(
  `^connector (${id}) serves (port|terminal|connection point|communication endpoint) (${id})$`,
  'i',
);
const label = (fact: QualifiedFactArtifact) => fact.metadata.source_label?.trim() ?? '';
const sourceText = (fact: QualifiedFactArtifact) =>
  fact.metadata.source_unit ? undefined : String(fact.metadata.raw_value).trim();
export const isSourceConnector = (fact: QualifiedFactArtifact) => declaration.test(label(fact));
export const isSourceConnectorAssociation = (fact: QualifiedFactArtifact) =>
  association.test(label(fact));

export function groupSourceConnectorRows(
  facts: readonly QualifiedFactArtifact[],
  kind: 'inventory' | 'attachment',
) {
  const groups = new Map<string, QualifiedFactArtifact[]>();
  for (const fact of facts) {
    const match = (kind === 'inventory' ? declaration : association).exec(
      label(fact).toLowerCase(),
    );
    if (!match) continue;
    const key = match.slice(1).join('.');
    groups.set(key, [...(groups.get(key) ?? []), fact]);
  }
  return [...groups.values()];
}

/** Connector inventory, its attachment, and the physical and electrical design
 * of an installed mate belong to different evidence. A family alone grants
 * neither pinout nor a compatible protocol. */
export function composeSourceConnectors(
  facts: readonly QualifiedFactArtifact[],
  owned: (fact: QualifiedFactArtifact) => boolean,
): Connector[] | undefined {
  const parts = new Map<string, Connector>();
  for (const fact of facts) {
    const match = declaration.exec(label(fact).toLowerCase());
    const value = sourceText(fact);
    if (!match || !value || !owned(fact)) return undefined;
    const [, id, member] = match;
    const field = member === 'family' ? 'type' : 'designation';
    const previous = parts.get(id) ?? { id };
    if (previous[field] !== undefined && previous[field] !== value) return undefined;
    parts.set(id, { ...previous, [field]: value });
  }
  return [...parts.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function composeSourceConnectorAssociations(
  facts: readonly QualifiedFactArtifact[],
  owned: (fact: QualifiedFactArtifact) => boolean,
): Association[] | undefined {
  const attachments = new Map<string, Association>();
  for (const fact of facts) {
    const match = association.exec(label(fact).toLowerCase());
    const reference = named.exec(sourceText(fact)?.toLowerCase() ?? '');
    if (!match || !reference || !owned(fact)) return undefined;
    const [, connector_id, kind, targetId] = reference;
    const kinds = {
      port: 'port',
      terminal: 'terminal',
      'connection point': 'connection_point',
      'communication endpoint': 'interaction_endpoint',
    } as const;
    const value = {
      id: match[1],
      connector_id,
      target: { kind: kinds[kind as keyof typeof kinds], id: targetId },
    };
    const prior = attachments.get(value.id);
    if (prior && deterministicSerialize(prior) !== deterministicSerialize(value)) return undefined;
    attachments.set(value.id, value);
  }
  return [...attachments.values()].sort((a, b) => a.id.localeCompare(b.id));
}
