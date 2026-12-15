import { canonicalIdForIdentity } from './product-canonical-identity.js';

export const COMMUNICATION_DEPENDENCY_COMPOSITION_REVISION =
  'production-communication-dependency.v1';

const labelPattern =
  /^(?:communication|control) (?:adapter|accessory) (required|optional) for ([a-z][a-z0-9-]*(?: [a-z][a-z0-9-]*)*)$/i;
const accessory =
  /^(\d+)\s*(?:x|×)\s+(.+?),\s*model ([a-z0-9][a-z0-9 ._-]*),\s*(?:order code|part) ([a-z0-9][a-z0-9._-]*)(?:; hardware revision ([a-z0-9][a-z0-9._-]*))?(?:; protocol ([a-z0-9][a-z0-9._/+ -]*))?$/i;

export const communicationDependencyHeading = (value: unknown) =>
  typeof value === 'string' &&
  /^(?:communication|control) (?:accessories|requirements|dependencies)$/i.test(value);

export function communicationDependencyMeaning(label: string) {
  const match = labelPattern.exec(label);
  if (!match?.[1] || !match[2]) return;
  return {
    relationship: /^required$/i.test(match[1]) ? ('required' as const) : ('optional' as const),
    mode: match[2].toLowerCase().replaceAll(' ', '-'),
  };
}

/** A publisher-named peer requires three independent identity literals. The
 * reviewable dependency can describe exact protocol and hardware revision.
 * Installed endpoint pairing and link availability are project evidence. */
export function readCommunicationDependency(label: string, raw: unknown, unit?: string) {
  const meaning = communicationDependencyMeaning(label);
  if (!meaning || typeof raw !== 'string' || unit !== undefined) return;
  const parts = accessory.exec(raw.trim());
  const count = Number(parts?.[1]);
  if (!parts?.[2] || !parts[3] || !parts[4] || !Number.isSafeInteger(count) || count < 1) return;
  const manufacturer = parts[2].trim();
  const model = parts[3].trim();
  const component_id = canonicalIdForIdentity({
    manufacturer,
    model,
    manufacturer_part_number: parts[4],
  });
  if (!/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/.test(component_id)) return;
  return {
    component_id,
    model,
    relationship: meaning.relationship,
    min_count: count,
    max_count: count,
    modes: [meaning.mode],
    compatible_revision: parts[5] ?? null,
    ...(parts[6] ? { protocol: parts[6].trim() } : {}),
  };
}
