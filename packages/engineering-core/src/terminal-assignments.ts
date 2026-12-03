import type { SourceGroundedDraft } from './source-grounded-draft.js';

type DraftPort = NonNullable<SourceGroundedDraft['ports']>[number];

export interface PublishedTerminalAssignment {
  readonly group_id: string;
  readonly designation: string;
  readonly label: string;
  readonly potential: 'positive' | 'negative' | 'functional_ground' | 'protective_earth';
  readonly source_fact_id: string;
}

/**
 * Convert an explicit, already transcribed group assignment table. Each
 * semicolon separates one assignment, and commas list discrete pin numbers
 * sharing the printed label. Do not parse prose, infer polarity from color,
 * resolve a range of pins, or infer an internal tie from repeated labels.
 */
export function publishedTerminalAssignments(
  draft: SourceGroundedDraft,
  port: DraftPort,
): PublishedTerminalAssignment[] {
  if (port.domain !== 'dc' || port.direction === 'bidirectional') return [];
  const quantity = port.direction + '_terminal_assignments';
  const rows = draft.facts.filter(
    (f) =>
      port.source_fact_ids.includes(f.id) &&
      f.quantity === quantity &&
      f.normalized.unit === 'text' &&
      typeof f.normalized.value === 'string' &&
      f.conditions.length === 0 &&
      f.unresolved_conditions.length === 0 &&
      f.disposition !== 'evidence_ambiguity',
  );
  if (rows.length !== 1) return [];
  const row = rows[0]!;
  const table = /^([^\s:]+)(?:\s*:\s*|\s+)(.+)$/.exec(String(row.normalized.value).trim());
  if (!table || table[1] !== port.id) return [];

  const pins = new Set<string>();
  const result: PublishedTerminalAssignment[] = [];
  for (const text of table[2]!.split(';')) {
    const rule = /^([1-9]\d*(?:\s*,\s*[1-9]\d*)*)\s*=\s*([+-][a-z][a-z0-9_]*|FG|PE)$/i.exec(
      text.trim(),
    );
    if (!rule) return [];
    const label = rule[2]!;
    const potential = label.startsWith('+')
      ? 'positive'
      : label.startsWith('-')
        ? 'negative'
        : label.toUpperCase() === 'FG'
          ? 'functional_ground'
          : 'protective_earth';
    for (const designation of rule[1]!.split(',').map((x) => x.trim())) {
      if (pins.has(designation)) return [];
      pins.add(designation);
      result.push({ group_id: port.id, designation, label, potential, source_fact_id: row.id });
    }
  }
  return result;
}

export function isPowerTerminal(assignment: PublishedTerminalAssignment): boolean {
  return assignment.potential === 'positive' || assignment.potential === 'negative';
}
