import type { DocumentBlock } from './production-contracts.js';
import type { DiscoveryFinding } from './document-reconciliation.js';
import {
  canonicalEngineeringTerm,
  observeScalar,
  observationInterval,
} from './observation-contract.js';
import type { ConsumerMeaning } from './consumer-rating-meaning.js';
import type { ProductInterfaceScope } from './product-interface-scope.js';
import contract from '../../../data/ingestion/observation-contract.json' with { type: 'json' };

// Reader assertions describe technical meaning, never a translated replacement
// for the evidence. Bind all axes and the original reading independently at
// the local replay boundary, even when no provider validated the packet.
export interface Reading {
  language: string;
  explanation: string;
  product_role: string;
  basis: string;
  mode: string;
  direction: string;
  domain: string;
  comparison: string;
  roles: string[];
  clarification: string;
}

export function validReading(reading: Reading) {
  const keys = Object.keys(contract.forms.interpretation);
  return (
    !!reading &&
    Object.keys(reading).length === keys.length &&
    keys.every((key) => {
      const v = reading[key as keyof Reading];
      return key === 'roles'
        ? Array.isArray(v) && v.every((s) => typeof s === 'string')
        : typeof v === 'string';
    })
  );
}

export function readingSummary(r: Reading) {
  // The complete explanation is untrusted presentation text. Never feed it
  // to a rule, mutate the quotation, or imply a language expert inspected it.
  return [
    'Source language ' + (r.language || 'unknown') + '.',
    'Proposed interpretation (en-US) — ' + (r.explanation || 'No explanation given.'),
    [r.product_role, r.direction, r.domain, r.basis, r.mode, r.comparison]
      .filter(Boolean)
      .map((v) => v.replaceAll('_', ' '))
      .join(' · '),
    r.clarification,
  ]
    .filter(Boolean)
    .join(' ');
}

type Result = { reason: string; meaning?: ConsumerMeaning; milliamperes?: number };
type Cell = NonNullable<DocumentBlock['cells']>[number];
function tableScope(cells: readonly Cell[], f: DiscoveryFinding, roles: string[]) {
  // A value must be owned by exactly one cited row and the exact model's
  // column. Do not interpret merged cells or inherit adjacent columns.
  const unique = (value: string) => {
    const matches = cells.filter((cell) => cell.value === value);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const [primary, ...rest] = f.citations.map((c) => unique(c.quote));
  const column = rest.find((_, i) => roles[i + 1] === 'column');
  if (
    !primary ||
    primary.kind !== 'data' ||
    f.literal !== primary.value ||
    !column ||
    column.value !== f.subject ||
    column.column !== primary.column ||
    column.row >= primary.row ||
    column.kind !== 'header' ||
    cells.some((cell) => (cell.rowspan ?? 1) !== 1 || (cell.colspan ?? 1) !== 1) ||
    cells.some(
      (cell) =>
        cell.column === primary.column &&
        cell.row > column.row &&
        cell.row < primary.row &&
        cell.kind === 'header',
    ) ||
    rest.some(
      (c, i) =>
        !c ||
        (c !== column &&
          (!['heading', 'row', 'unit'].includes(roles[i + 1]!) ||
            c.row !== primary.row ||
            c.column >= primary.column ||
            c.kind !== 'header')),
    ) ||
    !rest.some((c) => c !== column)
  )
    return;
  return rest.flatMap((cell) => (cell && cell !== column ? [cell.value] : []));
}

// Limit the language-independent bridge to complete unconditioned operating
// axes the ordinary consumers can represent. Other statements remain visible
// for clarification. A condition, separate note or disputed polarity cannot
// vanish merely because one numeric member has a recognized dimension.
export function interpretedOperand(f: DiscoveryFinding, blocks: DocumentBlock[]): Result {
  const r = f.interpretation!;
  const hold = (reason: string) => ({ reason });
  if (!r.explanation.trim() || !r.language.trim() || r.clarification.trim())
    return hold('interpretation_requires_clarification');
  if (f.conditions.length || r.roles.includes('exception') || r.roles.includes('condition'))
    return hold('conditions_or_restrictions_require_review');
  if (
    r.roles.length !== f.citations.length ||
    r.roles[0] !== 'primary' ||
    f.citations.some((c) => c.region) ||
    !blocks.length
  )
    return hold('incomplete_evidence_roles');
  const primary = blocks[0]!;
  const text = f.citations[0]!.quote;
  const count = f.citations.length - (r.product_role ? 1 : 0);
  if (r.product_role && !interpretedFunction(f, blocks))
    return hold('unbound_function_declaration');
  let headings: string[] = [];
  if (primary.kind === 'table') {
    const bound = tableScope(
      primary.cells ?? [],
      { ...f, citations: f.citations.slice(0, count) },
      r.roles,
    );
    if (!bound || blocks.slice(0, count).some((block) => block !== primary))
      return hold('unresolved_row_or_variant_column');
    headings = bound;
  } else {
    // Keep the exact complete line. Require a single self-identified model,
    // value and dimension. Additional numbers can denote variants or limits.
    if (
      count !== 1 ||
      !['text_block', 'paragraph', 'list_item'].includes(primary.kind) ||
      !text.startsWith(f.subject) ||
      !/^\s/u.test(text.slice(f.subject.length))
    )
      return hold('unresolved_model_ownership');
    const offset = text.indexOf(f.literal, f.subject.length);
    const prefix = text.slice(f.subject.length, offset).trim();
    if (
      offset < 0 ||
      /[\d+−<>=≤≥≈~-]$/u.test(prefix) ||
      /\d/u.test(prefix) ||
      !/^[.。]?$/u.test(text.slice(offset + f.literal.length).trim())
    )
      return hold('incomplete_literal_or_additional_scope');
  }
  if (r.mode !== 'all') return hold('unresolved_operating_mode');
  const concept = canonicalEngineeringTerm(f.concept);
  if (concept === 'charge_current') {
    if (r.basis !== 'continuous' || r.direction !== 'output' || r.domain !== 'dc')
      return hold('requires_continuous_dc_output');
    // A controlled domain token in the value or its own heading can refute
    // the interpretation even if the number itself has no domain suffix.
    const scope = [primary.kind === 'table' ? text : text.slice(f.subject.length), ...headings];
    if (scope.some((line) => /(?<![\p{L}\d])AC(?![\p{L}\d])/u.test(line)))
      return hold('conflicting_current_domain');
    const scalar = observeScalar(f.literal, concept, f.unit, headings, [text]);
    if (
      !scalar ||
      scalar.issue ||
      !['mA', 'A'].includes(scalar.unit) ||
      (scalar.domain && scalar.domain !== r.domain)
    )
      return hold('unverified_current_unit_or_value');
    if (r.comparison !== '<=' || !['=', '<='].includes(scalar.comparator))
      return hold('unsupported_limit_boundary');
    // The draft schema supports the exact SI milliampere conversion. Leave
    // other prefixes in their original evidence until a conversion exists.
    const value = Number(scalar.value) * (scalar.unit === 'mA' ? 0.001 : 1);
    if (!Number.isFinite(value) || value <= 0) return hold('invalid_current_magnitude');
    return {
      reason: 'confirmed_literal',
      ...(scalar.unit === 'mA' ? { milliamperes: Number(scalar.value) } : {}),
      meaning: {
        target: 'electrical.continuous_current_a',
        quantity: concept,
        value,
        unit: 'A',
        mode: r.mode,
        basis: 'continuous',
        direction: 'output',
        domain: 'dc',
        review: 'charging_output',
        conditions: [],
      },
    };
  }
  if (concept === 'ambient_temperature_range') {
    if (r.basis !== 'operating' || r.direction !== 'none' || r.domain !== 'none')
      return hold('requires_operating_ambient_scope');
    if (r.comparison !== 'closed') return hold('unsupported_interval_boundary');
    const interval = observeInterval(f.literal, f.unit, headings);
    if (!interval) return hold('unverified_temperature_interval_or_unit');
    return {
      reason: 'confirmed_literal',
      meaning: {
        target: 'thermal.operating_temperature_range_c',
        quantity: concept,
        value: interval,
        unit: 'degC',
        mode: 'all',
        basis: 'operating',
        review: 'ambient_point',
        // The operating-ambient interpretation explicitly carries a measurement
        // point. A property request at a cell or case cannot use it instead.
        conditions: [{ key: 'measurement_point', unit: 'text', value: 'ambient' }],
      },
    };
  }
  return hold('unsupported_engineering_meaning');
}

// A foreign-language declaration needs its own evidence. Only offer a
// function-only monitor for the independent ambient screen here. It has no
// assumed supply, sensing circuit, communications interface or terminals.
export function interpretedFunction(f: DiscoveryFinding, blocks: DocumentBlock[]) {
  const r = f.interpretation;
  const title = blocks.at(-1);
  if (
    r?.product_role !== 'monitor' ||
    r.roles.at(-1) !== 'function' ||
    f.concept !== 'ambient_temperature_range' ||
    blocks.length < 2 ||
    !title?.locator.path ||
    !['heading', 'text_block'].includes(title.kind) ||
    !title.content?.startsWith(f.subject) ||
    !/^\s+\p{L}[^\d]*$/u.test(title.content.slice(f.subject.length))
  )
    return;
  const evidence = [{ text: title.content, locator: title.locator.path }];
  return {
    role: 'monitor',
    token: 'monitor',
    evidence,
    identity_evidence: evidence,
    ports: [],
    logical: [],
    holds: [],
    family_review: false,
  } satisfies Omit<ProductInterfaceScope, 'capture_digest' | 'document_digest' | 'digest' | 'uri'>;
}

function observeInterval(literal: string, unit: string, headings: string[]) {
  const interval = observationInterval(literal);
  const dimension = observeScalar(literal, 'ambient_temperature', unit, headings);
  if (interval && dimension && !dimension.issue && dimension.unit === '°C')
    return { min: interval.min, max: interval.max };
}
