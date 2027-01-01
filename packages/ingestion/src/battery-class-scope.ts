import {
  noticeClauses,
  noticeQuantity,
  ownsNotice,
  scopedNotice,
} from './publication-applicability.js';
import { artifactDigest } from './production-contracts.js';
import type { ProductionIngestWorkflowResult } from './production-ingest-workflow.js';

// This identifies an applicability axis, not an operating voltage or
// permission. A bare voltage, range or measured terminal voltage cannot
// identify a battery class. Keep the condition on the original statement.
const designation =
  /^(?:nominal\s+battery(?:\s+voltage)?\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(?:V|volts?)|(\d+(?:\.\d+)?)\s*(?:V|volts?)\s+(?:nominal\s+battery|(?:battery\s+)?class))\b/i;

// Only the qualified charging-power schedule uses W/V as an ordered pair
// of output watts and nominal battery class. A bare voltage elsewhere is
// not a class. Use the same pair when reconciling a contrary printed row.
export function printedChargePair(label: string, literal: unknown) {
  if (typeof literal !== 'string' || !/^pv rated charge power$/i.test(label.trim())) return;
  const parts = /^((\d+(?:\.\d+)?)\s*W)\s*\/\s*(\d+(?:\.\d+)?)\s*V$/i.exec(literal.trim());
  if (!parts || !(Number(parts[3]) > 0)) return;
  return { reading: parts[1]!, watts: Number(parts[2]), voltage: Number(parts[3]) };
}

// A directed ceiling is adverse evidence only. Do not treat its value as
// an independently approved replacement nameplate. For example a printed
// limit in watts at one class does not erase the other classes or amperes.
export function directedPowerScope(text: string) {
  if (
    !/\d\s*(?:k?W|watts?)\b/i.test(text) ||
    !/\b(?:exceed(?:s|ing)?|limit(?:ed)?|cap|ceiling|maximum|derat\w*)\b/i.test(text) ||
    noticeQuantity(text) !== 'charge_power_limit'
  )
    return;
  return scopedNotice(text);
}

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
      // An explicit subject may govern an adjacent imperative in the same
      // printed statement. Keep the full witness, including its model. A
      // different named variant cannot inherit the publication's subject.
      const directive = directedPowerScope(quote);
      if (directive && ownsNotice(quote, model, false)) {
        return [{ model, quote, capture, locator: b.locator.path ?? b.id, ...directive }];
      }
      const body = subjectBody(quote, model);
      if (!body) return [];
      return noticeClauses(body).flatMap(({ clause }) => {
        const power = /\bpower\b|\d\s*(?:k?W|watts?)\b/i.test(clause);
        if (!designation.test(voltageClause(clause)) && !power) return [];
        const derated = /\b(?:derat(?:e[ds]?|ing)|no\s+rating|not\s+rated)\b/i.test(clause);
        const conditional =
          /\b(?:above|below|beyond|over|under|when|limited\s+to|must\s+not\s+exceed)\b/i.test(
            clause,
          );
        if (!derated && !(power && conditional)) return [];
        if (
          !power &&
          /\b(?:load|discharg\w*|accessor\w*|current|frequency|capacity|input)\b|\d\s*(?:A|amperes?|amps?)\b/i.test(
            clause,
          )
        )
          return [];
        if (/\bpower\b/i.test(clause) && noticeQuantity(clause) !== 'charge_power_limit') return [];
        const scope = scopedNotice(clause);
        return [{ model, quote, capture, locator: b.locator.path ?? b.id, ...scope }];
      });
    });
  });
}
