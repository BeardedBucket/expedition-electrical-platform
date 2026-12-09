import { createHash } from 'node:crypto';

const ownedSnapshots = new WeakSet<object>();

function visibleKeys(entry: object, array: boolean): string[] {
  const keys: string[] = [];
  for (const key of Reflect.ownKeys(entry)) {
    if (array && key === 'length') continue;
    const descriptor = Object.getOwnPropertyDescriptor(entry, key);
    if (typeof key !== 'string' || !descriptor?.enumerable || descriptor.get || descriptor.set)
      throw new TypeError(
        array
          ? 'Passport arrays cannot hide symbol, non-enumerable or accessor properties.'
          : 'Passport objects cannot hide symbol, non-enumerable or accessor properties.',
      );
    keys.push(key);
  }
  return keys;
}

/**
 * Check the portable JSON boundary before reading properties. Schema validators
 * use the same walk without allocating canonical text they would discard.
 * Encoding sorts object keys by code unit and preserves array order.
 */
function walkPortableValue(value: unknown, encode: boolean): string {
  const ancestors = new Set<object>();
  const visit = (entry: unknown): string => {
    if (
      entry === null ||
      typeof entry === 'string' ||
      typeof entry === 'boolean' ||
      (typeof entry === 'number' && Number.isFinite(entry))
    )
      return encode ? JSON.stringify(entry) : '';
    if (typeof entry !== 'object')
      throw new TypeError(
        'Passport inputs must be finite portable JSON; undefined is not an unknown value.',
      );
    if (ancestors.has(entry)) throw new TypeError('Passport inputs cannot contain cycles.');
    ancestors.add(entry);
    let result = '';
    if (Array.isArray(entry)) {
      // Length is the only intrinsic non-enumerable array property. Checking
      // keys also rules out a hole hidden by an extra enumerable property.
      const keys = visibleKeys(entry, true);
      if (
        keys.length !== entry.length ||
        keys.some((key) => {
          const index = Number(key);
          return (
            !Number.isInteger(index) || index < 0 || index >= entry.length || String(index) !== key
          );
        })
      )
        throw new TypeError('Passport arrays must be dense JSON arrays.');
      if (encode) result = `[${entry.map(visit).join(',')}]`;
      else for (let index = 0; index < entry.length; index++) visit(entry[index]);
    } else {
      const prototype = Object.getPrototypeOf(entry);
      if (prototype !== Object.prototype && prototype !== null)
        throw new TypeError('Passport objects must be plain JSON objects.');
      const keys = visibleKeys(entry, false).sort();
      const record = entry as Record<string, unknown>;
      if (encode)
        result = `{${keys.map((key) => `${JSON.stringify(key)}:${visit(record[key])}`).join(',')}}`;
      else for (const key of keys) visit(record[key]);
    }
    ancestors.delete(entry);
    return result;
  };
  return visit(value);
}

export function assertPortableValue(value: unknown): void {
  walkPortableValue(value, false);
}

export const serializePassportValue = (value: unknown): string => walkPortableValue(value, true);

/** Hash the exact UTF-8 bytes already emitted by the canonical encoder. */
export const digestPortableText = (canonical: string): string =>
  `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;

export const passportDigest = (value: unknown): string =>
  digestPortableText(serializePassportValue(value));

/** Freeze a validated copy without depending on either engineering authority. */
export function immutablePortableSnapshot<T>(value: T): T {
  const freeze = (entry: unknown): void => {
    if (entry && typeof entry === 'object') {
      Object.values(entry).forEach(freeze);
      Object.freeze(entry);
    }
  };
  const copy = JSON.parse(serializePassportValue(value)) as T;
  freeze(copy);
  if (copy && typeof copy === 'object') ownedSnapshots.add(copy);
  return copy;
}

/** Identity of a root copied and deeply frozen by the portable boundary. */
export function isOwnedPortableSnapshot(value: object): boolean {
  return ownedSnapshots.has(value);
}
