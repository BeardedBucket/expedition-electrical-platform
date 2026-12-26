/** Compare already scoped engineering values, never normalize the source
 * artifact itself. JSON object members are named axes. Sequence positions,
 * units, scalar types and every endpoint remain exact. Browser consumers
 * cannot import the Node passport encoder, and an equality predicate must
 * not rewrite a source statement, its identity or an approval snapshot. */
export function sameEngineeringValue(left: unknown, right: unknown): boolean {
  if (left === null || typeof left !== 'object')
    return (
      left === right &&
      (left === null ||
        typeof left === 'string' ||
        typeof left === 'boolean' ||
        Number.isFinite(left))
    );
  if (right === null || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++)
      if (
        !Object.hasOwn(left, i) ||
        !Object.hasOwn(right, i) ||
        !sameEngineeringValue(left[i], right[i])
      )
        return false;
    return true;
  }
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (k) =>
        Object.hasOwn(right, k) &&
        sameEngineeringValue(
          (left as Record<string, unknown>)[k],
          (right as Record<string, unknown>)[k],
        ),
    )
  );
}
