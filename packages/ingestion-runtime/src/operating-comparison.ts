import { isDeepStrictEqual } from 'node:util';
// Freeze at request construction, before incorporating arm-specific product
// records. Never compare a hand-picked subset of a resulting Passport. Keep
// array order, explicit omissions, topology and numeric units significant.
export interface OperatingRequest {
  project: Record<string, unknown>;
  operation: Record<string, unknown>;
  equipment: unknown[];
}
export function freezeOperatingRequest(input: OperatingRequest) {
  const snapshot = JSON.parse(JSON.stringify(input));
  if (
    !isDeepStrictEqual(snapshot, input) ||
    !Array.isArray(input.equipment) ||
    !input.equipment.length ||
    ![input.project, input.operation].every(
      (x) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length,
    )
  )
    throw Error('Incomplete or lossy comparison inputs');
  return JSON.stringify(input);
}
export function compareOperatingRequests(a: string, b: string, variation?: string) {
  const parse = (s: string) => {
    const p = JSON.parse(s);
    freezeOperatingRequest(p);
    return p;
  };
  const before = parse(a),
    after = parse(b);
  if (!isDeepStrictEqual(before, after)) {
    if (!variation?.trim()) throw Error('Unmatched project, equipment or operating inputs');
    return { matched: false, attributable: false, variation, before, after };
  }
  return { matched: true, attributable: !variation, variation };
}
