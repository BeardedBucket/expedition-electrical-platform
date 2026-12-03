import type { ComponentLibraryRecord } from './component-library.js';
import { validateComponentLibraryRecord } from './component-library.js';
import { hasCurrentCanonicalVerification } from './canonical-verification.js';
import { passportDigest, serializePassportValue } from './portable-json.js';

/** Simulation authority is an injected, process-local capability, never a field
 * accepted from a product or a substitute canonical verification event. The
 * serializable declaration is useful for review but loses authority on copying.
 * Re-creating it is an explicit sandbox operation, never official deserialization. */
export interface EvaluationProvenance {
  readonly version: 'engineering-evaluation-scope.v1';
  readonly evaluation_scope: 'sandbox';
  readonly evidence_authority: 'simulation_only';
  readonly sandbox_id: string;
  readonly catalog_digest: string;
  readonly authorization_digest: string;
}
export interface ProvisionalCatalogDeclaration {
  readonly version: 'provisional-engineering-catalog.v1';
  readonly id: string;
  readonly records: readonly ComponentLibraryRecord[];
  readonly fact_grants: readonly {
    component_id: string;
    record_digest: string;
    fact_ids: readonly string[];
  }[];
  readonly path_grants: readonly {
    component_id: string;
    path: string;
    value_digest: string;
    fact_ids: readonly string[];
  }[];
  readonly predicate_grants: readonly { id: string; fact_ids: readonly string[] }[];
  readonly installation_assumptions: readonly { id: string; statement: string }[];
}
export interface EngineeringEvaluationContext {
  readonly provenance: EvaluationProvenance;
  readonly declaration: ProvisionalCatalogDeclaration;
}
const contexts = new WeakSet<object>();
const immutableOwned = new WeakSet<object>();
const checkedCatalogs = new WeakMap<object, WeakSet<object>>();
const freeze = (v: unknown): void => {
  if (v && typeof v === 'object') {
    Object.values(v).forEach(freeze);
    Object.freeze(v);
    immutableOwned.add(v);
  }
};
/** Evaluation-owned, deeply immutable JSON copy. Only objects frozen through
 * this module are eligible for content-check memoization; freezing an untrusted
 * outer object cannot hide later nested mutations. No mutable caller is cached. */
export function immutableEngineeringSnapshot<T>(value: T): T {
  const copy = JSON.parse(serializePassportValue(value)) as T;
  freeze(copy);
  return copy;
}
const same = (a: unknown, b: unknown) => serializePassportValue(a) === serializePassportValue(b);
const closed = (v: object, keys: string[]) => {
  if (Object.keys(v).some((k) => !keys.includes(k)) || keys.some((k) => !(k in v)))
    throw new TypeError(
      'Closed sandbox declaration required; paths, trust flags and approval payloads are not accepted',
    );
};
/** Array IDs are literal (and can contain dots). Prefer their longest exact
 * prefix over interpreting an ID as a property path. No filesystem is involved. */
export function engineeringPathValue(value: unknown, path: string): unknown {
  if (!path) return value;
  if (Array.isArray(value)) {
    const row = value
      .filter(
        (v) =>
          v &&
          typeof v === 'object' &&
          typeof v.id === 'string' &&
          (path === v.id || path.startsWith(v.id + '.')),
      )
      .sort((a, b) => b.id.length - a.id.length)[0];
    return row
      ? engineeringPathValue(row, path === row.id ? '' : path.slice(row.id.length + 1))
      : undefined;
  }
  if (!value || typeof value !== 'object') return undefined;
  const dot = path.indexOf('.');
  const key = dot < 0 ? path : path.slice(0, dot);
  if (!Object.hasOwn(value, key) || ['__proto__', 'constructor', 'prototype'].includes(key))
    return undefined;
  return engineeringPathValue(
    (value as Record<string, unknown>)[key],
    dot < 0 ? '' : path.slice(dot + 1),
  );
}
export function createProvisionalEngineeringContext(
  input: ProvisionalCatalogDeclaration,
): EngineeringEvaluationContext {
  serializePassportValue(input);
  closed(input, [
    'version',
    'id',
    'records',
    'fact_grants',
    'path_grants',
    'predicate_grants',
    'installation_assumptions',
  ]);
  if (
    input.version !== 'provisional-engineering-catalog.v1' ||
    !input.id.trim() ||
    !input.records.length
  )
    throw new TypeError('Explicit sandbox catalog identity and inventory required');
  const d = JSON.parse(serializePassportValue(input)) as ProvisionalCatalogDeclaration;
  if (
    new Set(d.records.map((r) => r.id)).size !== d.records.length ||
    new Set(d.predicate_grants.map((g) => g.id)).size !== d.predicate_grants.length
  )
    throw new TypeError('Duplicate sandbox identity');
  for (const r of d.records) {
    if (
      !validateComponentLibraryRecord(r).ok ||
      r.verification_status !== 'unverified' ||
      'engineering_verification_history' in r
    )
      throw new TypeError('Sandbox requires unchanged unverified proposals, not approval events');
    const spec = r.engineering_profile?.source_specification;
    if (!spec || spec.product.model !== r.model || spec.sources.some((s) => s.model !== r.model))
      throw new TypeError('Exact source/model snapshot required');
  }
  for (const g of d.fact_grants) {
    closed(g, ['component_id', 'record_digest', 'fact_ids']);
    const r = d.records.find((r) => r.id === g.component_id);
    if (
      !r ||
      passportDigest(r) !== g.record_digest ||
      !g.fact_ids.length ||
      new Set(g.fact_ids).size !== g.fact_ids.length
    )
      throw new TypeError('Stale or non-allowlisted sandbox record');
    for (const id of g.fact_ids) {
      const f = r.engineering_profile!.source_specification!.facts.find((f) => f.id === id);
      const s = r.engineering_profile!.source_specification!.sources.find(
        (s) => s.id === f?.source_id,
      );
      if (
        !f ||
        !s ||
        s.content_digest !== f.context_digest ||
        f.disposition === 'evidence_ambiguity'
      )
        throw new TypeError('Source fact/model/hash scope is absent or disputed');
    }
  }
  if (new Set(d.fact_grants.map((g) => g.component_id)).size !== d.fact_grants.length)
    throw new TypeError('Duplicate component grant');
  const owns = (component: string, ids: readonly string[]) =>
    ids.length > 0 &&
    ids.every((id) =>
      d.fact_grants.find((g) => g.component_id === component)?.fact_ids.includes(id),
    );
  for (const g of d.path_grants) {
    closed(g, ['component_id', 'path', 'value_digest', 'fact_ids']);
    const r = d.records.find((r) => r.id === g.component_id);
    const v = r && engineeringPathValue(r, g.path);
    if (
      !r ||
      !g.path ||
      g.path.includes('..') ||
      g.path.includes('/') ||
      g.path.includes('\\') ||
      v === undefined ||
      passportDigest(v) !== g.value_digest ||
      !owns(g.component_id, g.fact_ids)
    )
      throw new TypeError('Exact source-bound path grant required');
    // A projected scalar/port cannot release unresolved source applicability.
    // Functional checks retain their normal typed hold/condition qualification.
    if (
      g.fact_ids.some(
        (id) =>
          r.engineering_profile!.source_specification!.facts.find((f) => f.id === id)!
            .unresolved_conditions.length,
      )
    )
      throw new TypeError('Unresolved source fact cannot authorize a projected path');
  }
  for (const g of d.predicate_grants) {
    closed(g, ['id', 'fact_ids']);
    if (!g.id || g.fact_ids.some((id) => !d.fact_grants.some((f) => f.fact_ids.includes(id))))
      throw new TypeError('Predicate grant outside nominated facts');
  }
  for (const a of d.installation_assumptions) {
    closed(a, ['id', 'statement']);
    if (!a.id || !a.statement.trim())
      throw new TypeError('Explicit installation assumption required');
  }
  const provenance: EvaluationProvenance = {
    version: 'engineering-evaluation-scope.v1',
    evaluation_scope: 'sandbox',
    evidence_authority: 'simulation_only',
    sandbox_id: d.id,
    catalog_digest: passportDigest(d.records),
    authorization_digest: passportDigest(d),
  };
  const context = { provenance, declaration: d };
  freeze(context);
  contexts.add(context);
  checkedCatalogs.set(context, new WeakSet());
  return context;
}
export function assertEvaluationContext(
  context: EngineeringEvaluationContext | undefined,
  catalog: readonly ComponentLibraryRecord[],
  marker?: EvaluationProvenance,
): void {
  if (!context) {
    if (marker) throw new TypeError('Sandbox artifact cannot enter official evaluation or replay');
    return;
  }
  if (!contexts.has(context) || (marker && !same(marker, context.provenance)))
    throw new TypeError('Explicit process-local sandbox authority required');
  for (const r of catalog) {
    const checked = checkedCatalogs.get(context)!;
    if (checked.has(r)) continue;
    const exact = context.declaration.records.find((c) => c.id === r.id);
    if (!exact || !same(exact, r))
      throw new TypeError('Catalog escaped immutable sandbox snapshot');
    if (immutableOwned.has(r)) checked.add(r);
  }
}
export function canUseEngineeringPath(
  record: ComponentLibraryRecord,
  path: string,
  context?: EngineeringEvaluationContext,
): boolean {
  if (!context)
    return record.verification_status === 'verified' && hasCurrentCanonicalVerification(record);
  assertEvaluationContext(context, [record]);
  const factPrefix = 'engineering_profile.source_specification.facts.';
  if (path.startsWith(factPrefix))
    return context.declaration.fact_grants.some(
      (g) => g.component_id === record.id && g.fact_ids.includes(path.slice(factPrefix.length)),
    );
  return context.declaration.path_grants.some(
    (g) => g.component_id === record.id && (path === g.path || path.startsWith(g.path + '.')),
  );
}
export function canUseEngineeringPredicate(
  context: EngineeringEvaluationContext,
  id: string,
  factIds: readonly string[],
): boolean {
  assertEvaluationContext(context, []);
  const g = context.declaration.predicate_grants.find((g) => g.id === id);
  return !!g && same([...new Set(g.fact_ids)].sort(), [...new Set(factIds)].sort());
}
