import type { ProductIdentity } from './contracts.js';

const slug = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const identityToken = (value: string | null | undefined) =>
  value?.trim().toLowerCase() || undefined;

export function sameCanonicalProduct(
  identity: ProductIdentity,
  existing: {
    manufacturer?: string;
    model?: string;
    part_number?: string | null;
  },
): boolean {
  const manufacturer = identityToken(identity.manufacturer);
  const model = identityToken(identity.model);
  const oldModel = identityToken(existing.model);
  const code = identityToken(identity.manufacturer_part_number);
  const oldCode = identityToken(existing.part_number);
  if (!manufacturer || manufacturer !== identityToken(existing.manufacturer)) return false;
  if (code && oldCode)
    return code === oldCode && (model === oldModel || model === code || oldModel === code);
  // Earlier reviewed records may omit the order code. The exact same
  // manufacturer and model still designate the existing amendment target.
  return !!model && model === oldModel;
}

export const canonicalIdForIdentity = (identity: ProductIdentity): string => {
  const key = identity.manufacturer_part_number ?? `${identity.manufacturer}-${identity.model}`;
  return `${slug(identity.manufacturer ?? 'component')}.${slug(key)}`;
};
