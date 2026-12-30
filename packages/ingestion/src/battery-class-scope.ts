import { artifactDigest } from './production-contracts.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';

// This identifies an applicability axis, not an operating voltage or
// permission. A bare voltage, range or measured terminal voltage cannot
// identify a battery class. Keep the condition on the original statement.
const designation =
  /^(?:nominal\s+battery(?:\s+voltage)?\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(?:V|volts?)|(\d+(?:\.\d+)?)\s*(?:V|volts?)\s+(?:nominal\s+battery|(?:battery\s+)?class))\b/i;

// A leading environmental clause is another axis, never a substitute
// for the nominal designation. Strip only a measured altitude qualifier.
function voltageClause(text: string) {
  return text
    .trim()
    .replace(
      /^(?:at|above|below|over|under)\s+\d+(?:\.\d+)?\s*(?:m|metres?|meters?|ft|feet)(?:\s+altitude)?\s*[,;:]\s*/i,
      '',
    );
}
export function nominalBatteryClasses(text: string): number[] {
  const values = new Set<number>();
  let remaining = voltageClause(text);
  while (remaining) {
    const token = designation.exec(remaining);
    if (!token) return [];
    const n = Number(token[1] ?? token[2]);
    if (!(n > 0 && Number.isFinite(n))) return [];
    values.add(n);
    remaining = remaining.slice(token[0].length).trim();
    const more = /^(?:,?\s*(?:and|or)\b|\/)\s*/i.exec(remaining);
    if (!more) break;
    const suffix = remaining.slice(more[0].length);
    if (!suffix) return [];
    // A conjunction can introduce a different axis such as altitude.
    // Reject an unparsed voltage below, including after such a qualifier.
    if (!designation.test(suffix)) break;
    remaining = suffix;
  }
  // Never narrow a multi-class statement to the first class while a
  // further voltage or range elsewhere in the clause is unaccounted for.
  if (/\d\s*(?:V|volts?)\b/i.test(remaining)) return [];
  return [...values].sort((a, b) => a - b);
}

function subjectBody(quote: string, model: string) {
  const text = quote.trim().replace(/^model\s+/i, '');
  if (!text.startsWith(model)) return;
  const rest = text.slice(model.length);
  if (!/^(?:\s|:)/.test(rest)) return;
  return rest.replace(/^\s*:?\s*/, '');
}

// Conditions are independent axes. Scope an adverse statement using its
// printed class. Extra context such as altitude cannot erase that axis or
// establish permission below the stated threshold. The actual derating
// law still needs evidence. Never narrow by an uncited suggestion.
export function citedClasses(model: string, lines: { text: string }[]) {
  return [
    ...new Set(
      lines.flatMap(({ text }) => {
        const body = subjectBody(text, model);
        return body ? nominalBatteryClasses(body) : [];
      }),
    ),
  ];
}

/** A withheld scope can be established directly from an exact-model note,
 * including when an optional reader misses it. Never turn a cross-reference
 * into a derating or let a load/current-only instruction displace power. */
export function deterministicRestrictions(p: ProductionIngestWorkflowResult) {
  const model = p.intake.product_model;
  const retained = new Set(
    p.captures
      .filter(
        (c) => c.snapshot && c.retention_status === 'retained' && c.disposition === 'authoritative',
      )
      .map((c) => artifactDigest(c)),
  );
  return p.document_extractions.flatMap((doc) => {
    const capture = doc.source_capture.digest;
    if (!retained.has(capture)) return [];
    return doc.blocks.flatMap((b) => {
      const quote = b.content;
      if (!quote || !['text_block', 'paragraph', 'list_item'].includes(b.kind)) return [];
      const body = subjectBody(quote, model);
      if (!body) return [];
      if (!designation.test(voltageClause(body))) return [];
      const classes = nominalBatteryClasses(body);
      const power = /\bpower\b|\d\s*(?:k?W|watts?)\b/i.test(body);
      const derated = /\b(?:derat(?:e[ds]?|ing)|no\s+rating|not\s+rated)\b/i.test(body);
      const conditional =
        /\b(?:above|below|beyond|over|under|when|limited\s+to|must\s+not\s+exceed)\b/i.test(body);
      if (!derated && !(power && conditional)) return [];
      if (
        /\b(?:load\s+(?:output|terminal|power)|discharg(?:e|ing)|input|accessor(?:y|ies))\b/i.test(
          body,
        ) ||
        (!power && /\b(?:current|frequency|capacity)\b|\d\s*(?:A|amperes?|amps?)\b/i.test(body))
      )
        return [];
      const source = { model, quote, capture, locator: b.locator.path ?? b.id };
      // If another voltage/range leaves the class ambiguous, retain a
      // power-only dispute. Never discard the restriction on parse failure.
      return (classes.length ? classes : [undefined]).map((nominal_v) => ({
        ...source,
        ...(nominal_v === undefined ? {} : { nominal_v }),
      }));
    });
  });
}
