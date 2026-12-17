import type { ProductIdentity } from './contracts.js';

const slug = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const canonicalIdForIdentity = (identity: ProductIdentity): string => {
  const key = identity.manufacturer_part_number ?? `${identity.manufacturer}-${identity.model}`;
  return `${slug(identity.manufacturer ?? 'component')}.${slug(key)}`;
};
