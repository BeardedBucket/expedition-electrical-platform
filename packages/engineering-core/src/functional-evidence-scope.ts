import type { ComponentLibraryRecord } from './component-library.js';

const unchanged = (_componentId: string, factId: string) => factId;

/** Authoring validates fact IDs inside a product. A system can combine equally
 * named facts from independently reviewed products. Distinguish these only in
 * the diagnostic copy. Canonical records and their content-bound authority keep
 * the original facts, while unambiguous historical outputs keep their IDs. */
export function scopeFunctionalEvidence(catalog: readonly ComponentLibraryRecord[]) {
  if (catalog.length < 2) return { catalog, evidenceId: unchanged };
  const firstOwners = new Map<string, string>();
  const repeated = new Map<string, Set<string>>();
  for (const { id, engineering_profile: profile } of catalog) {
    for (const { id: factId } of [
      ...(profile?.source_specification?.facts ?? []),
      ...(profile?.evidence ?? []),
    ]) {
      const first = firstOwners.get(factId);
      if (first === undefined) firstOwners.set(factId, id);
      else if (first !== id) {
        if (!repeated.has(factId)) repeated.set(factId, new Set([first]));
        repeated.get(factId)!.add(id);
      }
    }
  }
  if (!repeated.size) return { catalog, evidenceId: unchanged };
  const renamed = new Map<string, Map<string, string>>();
  for (const [factId, components] of repeated) {
    for (const componentId of components) {
      let scoped = 'product-source:' + JSON.stringify([componentId, factId]);
      // A local author may already use any literal ID. Reserve existing IDs
      // before allocating deterministic aliases, even for unrelated evidence.
      while (firstOwners.has(scoped)) scoped += ':';
      if (!renamed.has(componentId)) renamed.set(componentId, new Map());
      renamed.get(componentId)!.set(factId, scoped);
    }
  }
  const evidenceId = (componentId: string, factId: string) =>
    renamed.get(componentId)?.get(factId) ?? factId;

  return {
    evidenceId,
    catalog: catalog.map((record) => {
      if (!record.engineering_profile || !renamed.has(record.id)) return record;
      const alias = (id: string) => evidenceId(record.id, id);
      const scoped = structuredClone(record);
      const profile = scoped.engineering_profile!;
      for (const fact of profile.source_specification?.facts ?? []) fact.id = alias(fact.id);
      for (const entry of profile.evidence) entry.id = alias(entry.id);
      // These reference fields are shared across the source draft, projected
      // function contracts and profile ratings. Source IDs, port IDs, literals
      // and profile path ownership are independent and are never rewritten.
      const visit = (value: object) => {
        const fields = value as Record<string, unknown>;
        for (const [key, child] of Object.entries(fields)) {
          if (typeof child === 'string' && /(?:^|_)(?:evidence|fact)_id$/.test(key))
            fields[key] = alias(child);
          else if (Array.isArray(child) && /(?:^|_)(?:evidence|fact)_ids$/.test(key))
            fields[key] = child.map((id: string) => alias(id));
          else if (child && typeof child === 'object') visit(child);
        }
      };
      visit(scoped);
      return scoped;
    }),
  };
}
